import { z } from "zod";
import type { UserRole, WorkOrder } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import { assertTechnicianSelfWorkOrderCreator } from "./access";
import {
  notifyAssignedUser,
  workOrderNotificationTypeLabel,
} from "../notifications/work-order-notifications";
import {
  WORK_ORDER_PRIORITIES,
  type HandlingMethodCode,
  type ServiceTypeCode,
} from "./constants";
import { getDuplicateHintForWorkOrder } from "./duplicate-hints";
import {
  assertWorkOrderIdempotencyOwnership,
  findWorkOrderByIdempotencyKey,
  lockWorkOrderIdempotency,
  workOrderIdempotencyKeySchema,
} from "./idempotency";
import { generateWorkOrderNo } from "./order-number";
import { toExpectedVisitAtDate } from "./public-report";
import type { TechnicianWorkOrderSummary } from "./technician-create";

export const TECHNICIAN_WORK_ORDER_EVENT_ACTION = "TECHNICIAN_CREATE_SELF_ASSIGNED";
export const TECHNICIAN_SELF_DISPATCH_MARKER = "本人（自动）";
const TECH_ORDER_NO_ATTEMPTS = 3;

export type TechnicianWorkOrderActor = {
  id: string;
  name: string;
  role: UserRole;
};

function isValidLocalDateTime(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
    && date.getUTCHours() === hour
    && date.getUTCMinutes() === minute
    && date.getUTCSeconds() === second;
}

function normalizeFeeAmount(value: string | null): string | null {
  if (value === null) return null;
  const [intPart, fracPart = ""] = value.split(".");
  const normalizedInt = intPart.replace(/^0+(?=\d)/, "");
  return `${normalizedInt}.${(fracPart + "00").slice(0, 2)}`;
}

const requiredText = (max: number, label: string) => z.string()
  .trim()
  .min(1, `${label}不能为空`)
  .max(max, `${label}不能超过 ${max} 个字符`);

const serialNoSchema = z.string()
  .trim()
  .min(1, "设备 SN 不能为空")
  .max(100, "设备 SN 不能超过 100 个字符")
  .regex(/^[\x21-\x7e]+$/, "设备 SN 只能包含非空白的可见字符")
  .transform((value) => value.toUpperCase());

const optionalServiceTypeSchema = z.preprocess(
  (value) => (value === "" ? null : value),
  z.enum(["IN_WARRANTY", "OUT_OF_WARRANTY"]).nullable().optional(),
);

const optionalHandlingMethodSchema = z.preprocess(
  (value) => (value === "" ? null : value),
  z.enum(["ONSITE", "REMOTE", "OTHER"]).nullable().optional(),
);

const expectedVisitAtSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z.union([
    z.literal(""),
    z.string().refine(isValidLocalDateTime, "期望上门时间格式无效"),
  ]).nullable().optional(),
).transform((value): string | null | undefined => {
  if (value === undefined) return undefined;
  if (!value) return null;
  return value;
});

const feeAmountSchema = z.preprocess(
  (value) => {
    if (typeof value === "string") {
      const trimmed = value.trim();
      return trimmed === "" ? null : trimmed;
    }
    return value;
  },
  z.union([
    z.literal(null),
    z.string().regex(/^\d{1,10}(\.\d{1,2})?$/, "费用格式无效，最多 10 位整数且最多 2 位小数"),
  ]).optional(),
).transform((value): string | null | undefined => {
  if (value === undefined) return undefined;
  return normalizeFeeAmount(value);
});

export const createTechnicianWorkOrderSchema = z.object({
  idempotencyKey: workOrderIdempotencyKeySchema,
  orderType: z.enum(["REPAIR", "INSPECTION", "INSTALLATION"]),
  serialNo: serialNoSchema,
  contactName: requiredText(50, "联系人"),
  contactPhone: requiredText(32, "联系电话"),
  storeNameInput: requiredText(200, "门店名称"),
  serviceAddress: requiredText(200, "服务地址"),
  faultDescription: requiredText(2000, "任务说明"),
  expectedVisitAt: expectedVisitAtSchema,
  priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
  serviceType: optionalServiceTypeSchema,
  handlingMethod: optionalHandlingMethodSchema,
  feeAmount: feeAmountSchema,
}).strict().superRefine((value, context) => {
  if (value.orderType === "REPAIR") {
    if (!value.serviceType) {
      context.addIssue({
        code: "custom",
        path: ["serviceType"],
        message: "维修工单必须选择服务类型",
      });
    }
    if (!value.handlingMethod) {
      context.addIssue({
        code: "custom",
        path: ["handlingMethod"],
        message: "维修工单必须选择处理方式",
      });
    }
    return;
  }
  if (value.serviceType) {
    context.addIssue({
      code: "custom",
      path: ["serviceType"],
      message: "巡检和安装工单不适用服务类型",
    });
  }
  if (value.orderType === "INSPECTION" && value.feeAmount) {
    context.addIssue({
      code: "custom",
      path: ["feeAmount"],
      message: "巡检工单不适用费用",
    });
  }
});

function uniqueViolationTarget(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "P2002") {
    return null;
  }
  const meta = (error as { meta?: unknown }).meta;
  return JSON.stringify(meta ?? "").toLowerCase();
}

type CreatedWorkOrder = WorkOrder;

function toTechnicianWorkOrderSummary(order: CreatedWorkOrder): Omit<TechnicianWorkOrderSummary, "duplicateHint"> {
  return {
    id: order.id,
    orderNo: order.orderNo,
    orderType: order.orderType,
    source: order.source,
    status: order.status,
    priority: order.priority,
    creatorType: "USER",
    creatorNameSnapshot: order.creatorNameSnapshot,
    assigneeId: order.assigneeId!,
    dispatchedBy: order.dispatchedBy!,
    dispatchedAt: order.dispatchedAt!.toISOString(),
    customerId: order.customerId!,
    storeId: order.storeId!,
    deviceId: order.deviceId!,
    storeNameInput: order.storeNameInput,
    serviceAddress: order.serviceAddress,
    serialNoSnapshot: order.serialNoSnapshot,
    productSeries: order.productSeries!,
    productModel: order.productModel,
    contactName: order.contactName,
    contactPhone: order.contactPhone,
    faultDescription: order.faultDescription,
    expectedVisitAt: order.expectedVisitAt?.toISOString() ?? null,
    serviceType: order.serviceType,
    handlingMethod: order.handlingMethod,
    feeAmount: order.feeAmount?.toFixed(2) ?? null,
    version: order.version,
    createdAt: order.createdAt.toISOString(),
  };
}

async function loadTechnicianWorkOrderSummary(id: string): Promise<TechnicianWorkOrderSummary> {
  const order = await getPrismaClient().workOrder.findUnique({ where: { id } });
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  const duplicateHint = await getDuplicateHintForWorkOrder({
    id: order.id,
    serialNoSnapshot: order.serialNoSnapshot,
    deviceId: order.deviceId,
  });
  return {
    ...toTechnicianWorkOrderSummary(order),
    duplicateHint,
  };
}

export async function createTechnicianWorkOrder(
  actor: TechnicianWorkOrderActor,
  input: unknown,
  now = new Date(),
): Promise<TechnicianWorkOrderSummary> {
  assertTechnicianSelfWorkOrderCreator(actor);
  const data = createTechnicianWorkOrderSchema.parse(input);
  const prisma = getPrismaClient();
  const serviceType: ServiceTypeCode | null = data.orderType === "REPAIR" ? data.serviceType! : null;
  const handlingMethod: HandlingMethodCode = data.orderType === "REPAIR"
    ? data.handlingMethod!
    : (data.handlingMethod ?? "ONSITE");
  const feeAmount = data.orderType === "INSPECTION" ? null : (data.feeAmount ?? null);

  for (let attempt = 0; attempt < TECH_ORDER_NO_ATTEMPTS; attempt += 1) {
    const orderNo = generateWorkOrderNo(now);
    try {
      const workOrderId = await prisma.$transaction(async (tx) => {
        const currentUser = await tx.user.findUnique({
          where: { id: actor.id },
          select: { id: true, name: true, role: true, status: true },
        });
        if (!currentUser || currentUser.status !== "ACTIVE" || currentUser.role !== "TECHNICIAN") {
          throw new ApiError(403, "FORBIDDEN", "仅启用的维修人员可以自助创建工单");
        }
        await lockWorkOrderIdempotency(tx, data.idempotencyKey);
        const existing = await findWorkOrderByIdempotencyKey(tx, data.idempotencyKey);
        if (existing) {
          assertWorkOrderIdempotencyOwnership(existing, { source: "TECHNICIAN_MANUAL", createdBy: currentUser.id });
          return existing.id;
        }
        const actorName = currentUser.name.trim().slice(0, 100) || "维修人员";

        const device = await tx.device.findFirst({
          where: {
            serialNo: data.serialNo,
            status: "ACTIVE",
            store: {
              status: "ACTIVE",
              customer: { status: "ACTIVE" },
            },
          },
          select: {
            id: true,
            serialNo: true,
            productSeries: true,
            model: true,
            storeId: true,
            store: { select: { customerId: true } },
          },
        });
        if (!device) {
          throw new ApiError(404, "DEVICE_NOT_FOUND", "设备 SN 未匹配启用设备，不能创建工单");
        }

        const order = await tx.workOrder.create({
          data: {
            orderNo,
            orderType: data.orderType,
            source: "TECHNICIAN_MANUAL",
            idempotencyKey: data.idempotencyKey,
            creatorType: "USER",
            createdBy: currentUser.id,
            creatorNameSnapshot: actorName,
            customerId: device.store.customerId,
            storeId: device.storeId,
            deviceId: device.id,
            storeNameInput: data.storeNameInput,
            serialNoSnapshot: device.serialNo,
            productSeries: device.productSeries,
            productModel: device.model,
            status: "PENDING_ACCEPT",
            contactName: data.contactName,
            contactPhone: data.contactPhone,
            serviceAddress: data.serviceAddress,
            faultDescription: data.faultDescription,
            priority: data.priority ?? "NORMAL",
            expectedVisitAt: toExpectedVisitAtDate(data.expectedVisitAt ?? null),
            serviceType,
            handlingMethod,
            feeAmount,
            assigneeId: currentUser.id,
            dispatchedBy: currentUser.id,
            dispatchedAt: now,
            version: 0,
            createdAt: now,
            updatedAt: now,
          },
        });
        await tx.workOrderEvent.create({
          data: {
            workOrderId: order.id,
            action: TECHNICIAN_WORK_ORDER_EVENT_ACTION,
            fromStatus: null,
            toStatus: "PENDING_ACCEPT",
            fromAssigneeId: null,
            toAssigneeId: currentUser.id,
            actorId: currentUser.id,
            actorNameSnapshot: actorName,
            reason: TECHNICIAN_SELF_DISPATCH_MARKER,
            createdAt: now,
          },
        });
        await notifyAssignedUser(tx, currentUser.id, {
          workOrderId: order.id,
          title: "新工单已指派给你",
          content: `${order.orderNo}：${workOrderNotificationTypeLabel(order.orderType)}，门店 ${order.storeNameInput}，请及时接单`,
          createdAt: now,
        });
        return order.id;
      });
      return await loadTechnicianWorkOrderSummary(workOrderId);
    } catch (error) {
      const target = uniqueViolationTarget(error);
      if (target?.includes("order_no") || target?.includes("orderno")) continue;
      throw error;
    }
  }

  throw new Error("Failed to generate a unique work order number");
}

import { z } from "zod";
import type { Prisma, UserRole } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import { assertManualWorkOrderCreator } from "./access";
import {
  notifyServiceDesk,
  workOrderNotificationTypeLabel,
} from "../notifications/work-order-notifications";
import {
  WORK_ORDER_PRIORITIES,
  type HandlingMethodCode,
  type ServiceTypeCode,
} from "./constants";
import {
  assertWorkOrderIdempotencyOwnership,
  findWorkOrderByIdempotencyKey,
  lockWorkOrderIdempotency,
  workOrderIdempotencyKeySchema,
} from "./idempotency";
import { generateWorkOrderNo } from "./order-number";
import { getPendingRepairOrder } from "./pending-review-service";
import type { PendingRepairOrder } from "./pending-review";
import { toExpectedVisitAtDate } from "./public-report";

export const MANUAL_WORK_ORDER_EVENT_ACTION = "SERVICE_CREATE_MANUAL";
const MANUAL_ORDER_NO_ATTEMPTS = 3;

export type ManualWorkOrderActor = {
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

export const createManualWorkOrderSchema = z.object({
  idempotencyKey: workOrderIdempotencyKeySchema,
  orderType: z.enum(["REPAIR", "INSPECTION", "INSTALLATION"]),
  customerId: z.uuid(),
  storeId: z.uuid(),
  deviceId: z.uuid(),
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

async function loadArchiveForManualCreate(
  tx: Prisma.TransactionClient,
  data: ReturnType<typeof createManualWorkOrderSchema.parse>,
) {
  const customer = await tx.customer.findUnique({
    where: { id: data.customerId },
    select: { id: true, status: true },
  });
  if (!customer) throw new ApiError(404, "CUSTOMER_NOT_FOUND", "客户不存在");
  if (customer.status !== "ACTIVE") {
    throw new ApiError(409, "CUSTOMER_DISABLED", "客户已停用，不能创建工单");
  }

  const store = await tx.store.findUnique({
    where: { id: data.storeId },
    select: { id: true, customerId: true, status: true },
  });
  if (!store) throw new ApiError(404, "STORE_NOT_FOUND", "门店不存在");
  if (store.customerId !== data.customerId) {
    throw new ApiError(409, "ARCHIVE_MISMATCH", "所选门店不属于所选客户");
  }
  if (store.status !== "ACTIVE") {
    throw new ApiError(409, "STORE_DISABLED", "门店已停用，不能创建工单");
  }

  const device = await tx.device.findUnique({
    where: { id: data.deviceId },
    select: {
      id: true,
      storeId: true,
      serialNo: true,
      productSeries: true,
      model: true,
      status: true,
    },
  });
  if (!device) throw new ApiError(404, "DEVICE_NOT_FOUND", "设备不存在");
  if (device.storeId !== data.storeId) {
    throw new ApiError(409, "ARCHIVE_MISMATCH", "所选设备不属于所选门店");
  }
  if (device.status !== "ACTIVE") {
    throw new ApiError(409, "DEVICE_NOT_ACTIVE", "设备已停用，不能创建工单");
  }
  return { customer, store, device };
}

export async function createManualWorkOrder(
  actor: ManualWorkOrderActor,
  input: unknown,
  now = new Date(),
): Promise<PendingRepairOrder> {
  assertManualWorkOrderCreator(actor);
  const data = createManualWorkOrderSchema.parse(input);
  const prisma = getPrismaClient();
  const creatorName = actor.name.trim().slice(0, 100) || "客服";
  const serviceType: ServiceTypeCode | null = data.orderType === "REPAIR" ? data.serviceType! : null;
  const handlingMethod: HandlingMethodCode = data.orderType === "REPAIR"
    ? data.handlingMethod!
    : (data.handlingMethod ?? "ONSITE");
  const feeAmount = data.orderType === "INSPECTION" ? null : (data.feeAmount ?? null);

  for (let attempt = 0; attempt < MANUAL_ORDER_NO_ATTEMPTS; attempt += 1) {
    const orderNo = generateWorkOrderNo(now);
    try {
      const workOrderId = await prisma.$transaction(async (tx) => {
        await lockWorkOrderIdempotency(tx, data.idempotencyKey);
        const existing = await findWorkOrderByIdempotencyKey(tx, data.idempotencyKey);
        if (existing) {
          assertWorkOrderIdempotencyOwnership(existing, { source: "SERVICE_MANUAL", createdBy: actor.id });
          return existing.id;
        }
        const { customer, store, device } = await loadArchiveForManualCreate(tx, data);
        const order = await tx.workOrder.create({
          data: {
            orderNo,
            orderType: data.orderType,
            source: "SERVICE_MANUAL",
            idempotencyKey: data.idempotencyKey,
            creatorType: "USER",
            createdBy: actor.id,
            creatorNameSnapshot: creatorName,
            customerId: customer.id,
            storeId: store.id,
            deviceId: device.id,
            storeNameInput: data.storeNameInput,
            serialNoSnapshot: device.serialNo,
            productSeries: device.productSeries,
            productModel: device.model,
            status: "PENDING_DISPATCH",
            contactName: data.contactName,
            contactPhone: data.contactPhone,
            serviceAddress: data.serviceAddress,
            faultDescription: data.faultDescription,
            priority: data.priority ?? "NORMAL",
            expectedVisitAt: toExpectedVisitAtDate(data.expectedVisitAt ?? null),
            serviceType,
            handlingMethod,
            feeAmount,
            version: 0,
            createdAt: now,
            updatedAt: now,
          },
          select: { id: true },
        });
        await tx.workOrderEvent.create({
          data: {
            workOrderId: order.id,
            action: MANUAL_WORK_ORDER_EVENT_ACTION,
            fromStatus: null,
            toStatus: "PENDING_DISPATCH",
            fromAssigneeId: null,
            toAssigneeId: null,
            actorId: actor.id,
            actorNameSnapshot: creatorName,
            reason: null,
            createdAt: now,
          },
        });
        await notifyServiceDesk(tx, {
          workOrderId: order.id,
          title: "新工单待分派",
          content: `${orderNo}：${workOrderNotificationTypeLabel(data.orderType)}，门店 ${data.storeNameInput}，请及时分派`,
          createdAt: now,
        });
        return order.id;
      });
      const created = await getPendingRepairOrder(workOrderId);
      if (!created) throw new Error("Created work order could not be loaded");
      return created;
    } catch (error) {
      const target = uniqueViolationTarget(error);
      if (target?.includes("order_no") || target?.includes("orderno")) continue;
      throw error;
    }
  }

  throw new Error("Failed to generate a unique work order number");
}

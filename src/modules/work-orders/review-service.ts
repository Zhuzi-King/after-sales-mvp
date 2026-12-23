import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import {
  HANDLING_METHODS,
  SERVICE_TYPES,
  WORK_ORDER_CANCEL_TYPES,
  WORK_ORDER_PRIORITIES,
} from "./constants";
import { getPendingRepairOrder } from "./pending-review-service";
import type { PendingRepairOrder } from "./pending-review";
import { normalizeSerialNoForMatch, toExpectedVisitAtDate } from "./public-report";

export const WORK_ORDER_EVENT_ACTIONS = {
  serviceUpdateInfo: "SERVICE_UPDATE_INFO",
  serviceConfirm: "SERVICE_CONFIRM",
  serviceCancel: "SERVICE_CANCEL",
} as const;

export type ReviewActor = {
  id: string;
  name: string;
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

const optionalNullableText = (max: number, label: string) => z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z.union([
    z.literal(""),
    z.string().max(max, `${label}不能超过 ${max} 个字符`),
  ]).nullable().optional(),
).transform((value): string | null | undefined => {
  if (value === undefined) return undefined;
  if (!value) return null;
  return value;
});

const serialNoSchema = z.string()
  .trim()
  .min(1, "设备 SN 不能为空")
  .max(100, "设备 SN 不能超过 100 个字符")
  .regex(/^[\x21-\x7e]+$/, "设备 SN 只能包含非空白的可见字符");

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

const optionalServiceTypeSchema = z.preprocess(
  (value) => (value === "" ? null : value),
  z.enum(SERVICE_TYPES).nullable().optional(),
);

const optionalHandlingMethodSchema = z.preprocess(
  (value) => (value === "" ? null : value),
  z.enum(HANDLING_METHODS).nullable().optional(),
);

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

const updateReviewOrderBaseSchema = z.object({
  version: z.number().int().min(0),
  contactName: requiredText(50, "联系人").optional(),
  contactPhone: requiredText(32, "联系电话").optional(),
  storeNameInput: requiredText(200, "门店名称").optional(),
  serviceAddress: requiredText(200, "服务地址").optional(),
  serialNoSnapshot: serialNoSchema.optional(),
  productSeries: optionalNullableText(100, "产品系列"),
  productModel: optionalNullableText(100, "产品型号"),
  faultDescription: requiredText(2000, "故障描述").optional(),
  expectedVisitAt: expectedVisitAtSchema,
  priority: z.enum(WORK_ORDER_PRIORITIES).optional(),
  serviceType: optionalServiceTypeSchema,
  handlingMethod: optionalHandlingMethodSchema,
  feeAmount: feeAmountSchema,
  deviceId: z.uuid().optional(),
}).strict();

const REVIEW_INFO_FIELDS = [
  "contactName",
  "contactPhone",
  "storeNameInput",
  "serviceAddress",
  "serialNoSnapshot",
  "productSeries",
  "productModel",
  "faultDescription",
  "expectedVisitAt",
  "priority",
  "serviceType",
  "handlingMethod",
  "feeAmount",
  "deviceId",
] as const;

export const updateReviewOrderSchema = updateReviewOrderBaseSchema.superRefine((value, context) => {
  if (REVIEW_INFO_FIELDS.every((field) => value[field] === undefined)) {
    context.addIssue({
      code: "custom",
      message: "至少提供一个需要保存的资料字段",
    });
  }
});

export const confirmReviewOrderSchema = z.object({
  version: z.number().int().min(0),
}).strict();

export const cancelReviewOrderSchema = z.object({
  version: z.number().int().min(0),
  cancelType: z.enum(WORK_ORDER_CANCEL_TYPES),
  cancelReason: z.string()
    .trim()
    .min(2, "作废原因至少 2 个字符")
    .max(500, "作废原因不能超过 500 个字符"),
}).strict();

type ReviewOrderRecord = Prisma.WorkOrderGetPayload<{
  include: { device: { include: { store: true } } };
}>;

function actorNameSnapshot(actor: ReviewActor) {
  const name = actor.name.trim();
  return name || "客服";
}

function sameDate(left: Date | null, right: Date | null) {
  return (left?.getTime() ?? null) === (right?.getTime() ?? null);
}

async function loadReviewOrderOrThrow(tx: Prisma.TransactionClient, id: string): Promise<ReviewOrderRecord> {
  const order = await tx.workOrder.findUnique({
    where: { id },
    include: { device: { include: { store: true } } },
  });
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  return order;
}

function assertPendingConfirm(order: { status: string }) {
  if (order.status !== "PENDING_CONFIRM") {
    throw new ApiError(409, "INVALID_WORK_ORDER_STATE", "当前工单状态不允许此操作");
  }
}

function assertVersion(order: { version: number }, expectedVersion: number) {
  if (order.version !== expectedVersion) {
    throw new ApiError(409, "WORK_ORDER_VERSION_CONFLICT", "工单已被他人修改，请刷新后重试");
  }
}

async function throwConditionalUpdateFailure(tx: Prisma.TransactionClient, id: string): Promise<never> {
  const current = await tx.workOrder.findUnique({
    where: { id },
    select: { status: true },
  });
  if (!current) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  if (current.status !== "PENDING_CONFIRM") {
    throw new ApiError(409, "INVALID_WORK_ORDER_STATE", "当前工单状态不允许此操作");
  }
  throw new ApiError(409, "WORK_ORDER_VERSION_CONFLICT", "工单已被他人修改，请刷新后重试");
}

function readinessIssues(order: ReviewOrderRecord): string[] {
  const issues: string[] = [];
  if (!order.deviceId || !order.device) {
    issues.push("关联设备档案");
  } else {
    if (order.device.status !== "ACTIVE") issues.push("关联设备处于启用状态");
    if (normalizeSerialNoForMatch(order.serialNoSnapshot) !== normalizeSerialNoForMatch(order.device.serialNo)) {
      issues.push("设备 SN 与设备档案一致");
    }
    if (order.storeId !== order.device.storeId) issues.push("门店归属与设备档案一致");
    if (order.customerId !== order.device.store.customerId) issues.push("客户归属与设备档案一致");
  }
  if (!order.contactName.trim()) issues.push("联系人");
  if (!order.contactPhone.trim()) issues.push("联系电话");
  if (!order.storeNameInput.trim()) issues.push("门店名称");
  if (!order.serviceAddress.trim()) issues.push("服务地址");
  if (!order.serialNoSnapshot.trim()) issues.push("设备 SN");
  if (!order.productSeries?.trim()) issues.push("产品系列");
  if (!order.faultDescription.trim()) issues.push("故障描述");
  if (order.orderType === "REPAIR") {
    if (!order.serviceType) issues.push("服务类型");
    if (!order.handlingMethod) issues.push("处理方式");
  }
  return issues;
}

async function loadUpdatedOrder(id: string): Promise<PendingRepairOrder> {
  const order = await getPendingRepairOrder(id);
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  return order;
}

export async function updateRepairOrderReviewInfo(
  actor: ReviewActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<PendingRepairOrder> {
  const id = z.uuid().parse(workOrderId);
  const data = updateReviewOrderSchema.parse(input);
  const prisma = getPrismaClient();

  await prisma.$transaction(async (tx) => {
    const before = await loadReviewOrderOrThrow(tx, id);
    assertPendingConfirm(before);
    assertVersion(before, data.version);

    const next = {
      contactName: data.contactName ?? before.contactName,
      contactPhone: data.contactPhone ?? before.contactPhone,
      storeNameInput: data.storeNameInput ?? before.storeNameInput,
      serviceAddress: data.serviceAddress ?? before.serviceAddress,
      serialNoSnapshot: data.serialNoSnapshot ?? before.serialNoSnapshot,
      productSeries: data.productSeries !== undefined ? data.productSeries : before.productSeries,
      productModel: data.productModel !== undefined ? data.productModel : before.productModel,
      faultDescription: data.faultDescription ?? before.faultDescription,
      expectedVisitAt: data.expectedVisitAt !== undefined
        ? toExpectedVisitAtDate(data.expectedVisitAt)
        : before.expectedVisitAt,
      priority: data.priority ?? before.priority,
      serviceType: data.serviceType !== undefined ? data.serviceType : before.serviceType,
      handlingMethod: data.handlingMethod !== undefined ? data.handlingMethod : before.handlingMethod,
      feeAmount: data.feeAmount !== undefined
        ? data.feeAmount
        : (before.feeAmount ? normalizeFeeAmount(before.feeAmount.toFixed(2)) : null),
    };

    let nextDeviceId = before.deviceId;
    let nextCustomerId = before.customerId;
    let nextStoreId = before.storeId;
    let linkedDevice = before.device;

    if (data.deviceId !== undefined) {
      const device = await tx.device.findUnique({
        where: { id: data.deviceId },
        include: { store: true },
      });
      if (!device) throw new ApiError(404, "DEVICE_NOT_FOUND", "设备档案不存在");
      if (device.status !== "ACTIVE") {
        throw new ApiError(409, "DEVICE_NOT_ACTIVE", "只能关联启用中的设备档案");
      }
      if (normalizeSerialNoForMatch(device.serialNo) !== normalizeSerialNoForMatch(next.serialNoSnapshot)) {
        throw new ApiError(
          409,
          "DEVICE_SERIAL_MISMATCH",
          `工单设备 SN 与所选设备档案不一致（档案 SN：${device.serialNo}），请先修正设备 SN`,
        );
      }
      nextDeviceId = device.id;
      nextCustomerId = device.store.customerId;
      nextStoreId = device.storeId;
      linkedDevice = device;
    } else {
      const normalizedBeforeSerial = normalizeSerialNoForMatch(before.serialNoSnapshot);
      const normalizedNextSerial = normalizeSerialNoForMatch(next.serialNoSnapshot);
      const keepCurrentLink = before.deviceId !== null && normalizedNextSerial === normalizedBeforeSerial;
      if (!keepCurrentLink) {
        const matchedDevice = await tx.device.findFirst({
          where: { serialNo: normalizedNextSerial, status: "ACTIVE" },
          include: { store: true },
        });
        if (matchedDevice) {
          nextDeviceId = matchedDevice.id;
          nextCustomerId = matchedDevice.store.customerId;
          nextStoreId = matchedDevice.storeId;
          linkedDevice = matchedDevice;
        } else {
          nextDeviceId = null;
          nextCustomerId = null;
          nextStoreId = null;
          linkedDevice = null;
        }
      }
    }

    const changes: string[] = [];
    if (next.contactName !== before.contactName) changes.push("联系人");
    if (next.contactPhone !== before.contactPhone) changes.push("联系电话");
    if (next.storeNameInput !== before.storeNameInput) changes.push("门店名称");
    if (next.serviceAddress !== before.serviceAddress) changes.push("服务地址");
    if (next.serialNoSnapshot !== before.serialNoSnapshot) changes.push("设备 SN");
    if (next.productSeries !== before.productSeries) changes.push("产品系列");
    if (next.productModel !== before.productModel) changes.push("产品型号");
    if (next.faultDescription !== before.faultDescription) changes.push("故障描述");
    if (!sameDate(next.expectedVisitAt, before.expectedVisitAt)) changes.push("期望上门时间");
    if (next.priority !== before.priority) changes.push("优先级");
    if (next.serviceType !== before.serviceType) changes.push("服务类型");
    if (next.handlingMethod !== before.handlingMethod) changes.push("处理方式");
    if (next.feeAmount !== (before.feeAmount ? normalizeFeeAmount(before.feeAmount.toFixed(2)) : null)) {
      changes.push("费用");
    }
    if (nextDeviceId !== before.deviceId) {
      if (nextDeviceId && linkedDevice) {
        changes.push(`关联设备 ${linkedDevice.deviceCode}`);
      } else {
        changes.push("解除设备关联");
      }
    }

    if (changes.length === 0) return;

    const updated = await tx.workOrder.updateMany({
      where: { id, status: "PENDING_CONFIRM", version: data.version },
      data: {
        ...next,
        customerId: nextCustomerId,
        storeId: nextStoreId,
        deviceId: nextDeviceId,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) return throwConditionalUpdateFailure(tx, id);

    await tx.workOrderEvent.create({
      data: {
        workOrderId: id,
        action: WORK_ORDER_EVENT_ACTIONS.serviceUpdateInfo,
        fromStatus: "PENDING_CONFIRM",
        toStatus: "PENDING_CONFIRM",
        fromAssigneeId: null,
        toAssigneeId: null,
        actorId: actor.id,
        actorNameSnapshot: actorNameSnapshot(actor),
        reason: `更新资料：${changes.join("、")}`.slice(0, 500),
        createdAt: now,
      },
    });
  });

  return loadUpdatedOrder(id);
}

export async function confirmRepairOrder(
  actor: ReviewActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<PendingRepairOrder> {
  const id = z.uuid().parse(workOrderId);
  const data = confirmReviewOrderSchema.parse(input);
  const prisma = getPrismaClient();

  await prisma.$transaction(async (tx) => {
    const before = await loadReviewOrderOrThrow(tx, id);
    assertPendingConfirm(before);
    assertVersion(before, data.version);

    const issues = readinessIssues(before);
    if (issues.length > 0) {
      throw new ApiError(
        409,
        "WORK_ORDER_INCOMPLETE",
        `工单资料不完整，不能确认进入待分派：${issues.join("、")}`,
      );
    }

    const device = before.device!;
    const updated = await tx.workOrder.updateMany({
      where: { id, status: "PENDING_CONFIRM", version: data.version },
      data: {
        status: "PENDING_DISPATCH",
        confirmedBy: actor.id,
        confirmedAt: now,
        customerId: device.store.customerId,
        storeId: device.storeId,
        deviceId: device.id,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) return throwConditionalUpdateFailure(tx, id);

    await tx.workOrderEvent.create({
      data: {
        workOrderId: id,
        action: WORK_ORDER_EVENT_ACTIONS.serviceConfirm,
        fromStatus: "PENDING_CONFIRM",
        toStatus: "PENDING_DISPATCH",
        fromAssigneeId: null,
        toAssigneeId: null,
        actorId: actor.id,
        actorNameSnapshot: actorNameSnapshot(actor),
        reason: null,
        createdAt: now,
      },
    });
  });

  return loadUpdatedOrder(id);
}

export async function cancelRepairOrder(
  actor: ReviewActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<PendingRepairOrder> {
  const id = z.uuid().parse(workOrderId);
  const data = cancelReviewOrderSchema.parse(input);
  const prisma = getPrismaClient();

  await prisma.$transaction(async (tx) => {
    const before = await loadReviewOrderOrThrow(tx, id);
    assertPendingConfirm(before);
    assertVersion(before, data.version);

    const updated = await tx.workOrder.updateMany({
      where: { id, status: "PENDING_CONFIRM", version: data.version },
      data: {
        status: "CANCELLED",
        cancelType: data.cancelType,
        cancelReason: data.cancelReason,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) return throwConditionalUpdateFailure(tx, id);

    await tx.workOrderEvent.create({
      data: {
        workOrderId: id,
        action: WORK_ORDER_EVENT_ACTIONS.serviceCancel,
        fromStatus: "PENDING_CONFIRM",
        toStatus: "CANCELLED",
        fromAssigneeId: null,
        toAssigneeId: null,
        actorId: actor.id,
        actorNameSnapshot: actorNameSnapshot(actor),
        reason: data.cancelReason,
        createdAt: now,
      },
    });
  });

  return loadUpdatedOrder(id);
}

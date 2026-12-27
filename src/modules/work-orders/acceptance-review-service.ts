import { z } from "zod";
import type { Prisma, UserRole } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import {
  assertWorkOrderOperation,
  assertWorkOrderReviewer,
  assertWorkOrderStatus,
} from "./access";
import type { WorkOrderDetail } from "./detail";
import { getWorkOrderDetail } from "./detail-service";
import type { WorkOrderStatus } from "./constants";
import {
  validateServiceRecordContent,
  type ServiceRecordOrderType,
} from "./service-record";
import { assertWorkOrderTransition } from "./state-machine";
import {
  notifyAssignedUser,
  notifyServiceDesk,
} from "../notifications/work-order-notifications";

export const WORK_ORDER_ACCEPTANCE_EVENT_ACTIONS = {
  submitReview: "TECHNICIAN_SUBMIT_REVIEW",
  approve: "SERVICE_REVIEW_APPROVE",
  reject: "SERVICE_REVIEW_REJECT",
} as const;

export const SUBMITTABLE_REVIEW_STATUSES = ["IN_SERVICE"] as const satisfies readonly WorkOrderStatus[];
export const REVIEWABLE_WORK_ORDER_STATUSES = ["PENDING_REVIEW"] as const satisfies readonly WorkOrderStatus[];

export type AcceptanceReviewActor = {
  id: string;
  name: string;
  role: UserRole;
};

const optionalNoteSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z.union([
    z.literal(""),
    z.string().max(500, "验收备注不能超过 500 个字符"),
  ]).nullable().optional(),
).transform((value): string | null => (value ? value : null));

export const submitWorkOrderReviewSchema = z.object({
  version: z.number().int().min(0),
}).strict();

export const approveWorkOrderReviewSchema = z.object({
  version: z.number().int().min(0),
  note: optionalNoteSchema,
}).strict();

export const rejectWorkOrderReviewSchema = z.object({
  version: z.number().int().min(0),
  reason: z.string()
    .trim()
    .min(2, "驳回原因至少 2 个字符")
    .max(500, "驳回原因不能超过 500 个字符"),
}).strict();

type AcceptanceOrderRecord = Prisma.WorkOrderGetPayload<{
  include: {
    events: { select: { toAssigneeId: true } };
    serviceRecord: true;
  };
}>;

function actorNameSnapshot(actor: AcceptanceReviewActor, fallback: string) {
  const name = actor.name.trim();
  return name || fallback;
}

function assertExpectedVersion(order: { version: number }, expectedVersion: number) {
  if (order.version !== expectedVersion) {
    throw new ApiError(409, "WORK_ORDER_VERSION_CONFLICT", "工单已被他人修改，请刷新后重试");
  }
}

async function loadAcceptanceOrderOrThrow(
  tx: Prisma.TransactionClient,
  id: string,
): Promise<AcceptanceOrderRecord> {
  const order = await tx.workOrder.findUnique({
    where: { id },
    include: {
      events: { select: { toAssigneeId: true } },
      serviceRecord: true,
    },
  });
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  return order;
}

function previousAssigneeIds(order: AcceptanceOrderRecord) {
  return order.events
    .map((event) => event.toAssigneeId)
    .filter((assigneeId): assigneeId is string => Boolean(assigneeId));
}

function assertCompleteServiceRecord(order: AcceptanceOrderRecord, action: "提交验收" | "验收") {
  const record = order.serviceRecord;
  if (!record) {
    throw new ApiError(409, "SERVICE_RECORD_REQUIRED", `请先保存服务记录后再${action}`);
  }
  try {
    validateServiceRecordContent(order.orderType as ServiceRecordOrderType, {
      result: record.result,
      actualFault: record.actualFault,
      solution: record.solution,
      notes: record.notes,
    });
  } catch (error) {
    if (error instanceof ApiError) {
      throw new ApiError(
        409,
        "SERVICE_RECORD_INCOMPLETE",
        `服务记录不完整，请先补充后再${action}：${error.message}`,
      );
    }
    throw error;
  }
}

async function throwConditionalUpdateFailure(
  tx: Prisma.TransactionClient,
  id: string,
  allowedStatuses: readonly WorkOrderStatus[],
  expectedAssigneeId?: string,
): Promise<never> {
  const current = await tx.workOrder.findUnique({
    where: { id },
    select: { status: true, assigneeId: true },
  });
  if (!current) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  if (!allowedStatuses.includes(current.status as WorkOrderStatus)) {
    throw new ApiError(409, "INVALID_WORK_ORDER_STATE", "当前工单状态不允许此操作");
  }
  if (expectedAssigneeId && current.assigneeId !== expectedAssigneeId) {
    throw new ApiError(403, "WORK_ORDER_OUT_OF_SCOPE", "只有当前负责人可以操作该工单");
  }
  throw new ApiError(409, "WORK_ORDER_VERSION_CONFLICT", "工单已被他人修改，请刷新后重试");
}

export async function submitWorkOrderForReview(
  actor: AcceptanceReviewActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<WorkOrderDetail> {
  const id = z.uuid().parse(workOrderId);
  const data = submitWorkOrderReviewSchema.parse(input);
  const prisma = getPrismaClient();

  await prisma.$transaction(async (tx) => {
    const before = await loadAcceptanceOrderOrThrow(tx, id);
    assertWorkOrderOperation(actor, {
      assigneeId: before.assigneeId,
      previousAssigneeIds: previousAssigneeIds(before),
      status: before.status as WorkOrderStatus,
    }, SUBMITTABLE_REVIEW_STATUSES);
    assertExpectedVersion(before, data.version);
    assertCompleteServiceRecord(before, "提交验收");
    assertWorkOrderTransition(before.status as WorkOrderStatus, "PENDING_REVIEW");

    const updated = await tx.workOrder.updateMany({
      where: {
        id,
        status: "IN_SERVICE",
        assigneeId: actor.id,
        version: data.version,
      },
      data: {
        status: "PENDING_REVIEW",
        submittedReviewAt: now,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) {
      return throwConditionalUpdateFailure(tx, id, SUBMITTABLE_REVIEW_STATUSES, actor.id);
    }

    await tx.serviceRecord.update({
      where: { workOrderId: id },
      data: { submittedAt: now },
    });

    await tx.workOrderEvent.create({
      data: {
        workOrderId: id,
        action: WORK_ORDER_ACCEPTANCE_EVENT_ACTIONS.submitReview,
        fromStatus: "IN_SERVICE",
        toStatus: "PENDING_REVIEW",
        fromAssigneeId: null,
        toAssigneeId: null,
        actorId: actor.id,
        actorNameSnapshot: actorNameSnapshot(actor, "维修人员"),
        reason: null,
        createdAt: now,
      },
    });

    await notifyServiceDesk(tx, {
      workOrderId: id,
      title: "工单待验收",
      content: `${before.orderNo}：${actorNameSnapshot(actor, "维修人员")} 已提交验收，请及时验收`,
      createdAt: now,
    });

    await tx.serviceRecordDraft.deleteMany({ where: { workOrderId: id } });
  });

  return getWorkOrderDetail(actor, id);
}

export async function approveWorkOrderReview(
  actor: AcceptanceReviewActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<WorkOrderDetail> {
  assertWorkOrderReviewer(actor);
  const id = z.uuid().parse(workOrderId);
  const data = approveWorkOrderReviewSchema.parse(input);
  const prisma = getPrismaClient();

  await prisma.$transaction(async (tx) => {
    const before = await loadAcceptanceOrderOrThrow(tx, id);
    assertWorkOrderStatus(before.status as WorkOrderStatus, REVIEWABLE_WORK_ORDER_STATUSES);
    assertExpectedVersion(before, data.version);
    assertCompleteServiceRecord(before, "验收");
    assertWorkOrderTransition(before.status as WorkOrderStatus, "COMPLETED");

    const updated = await tx.workOrder.updateMany({
      where: { id, status: "PENDING_REVIEW", version: data.version },
      data: {
        status: "COMPLETED",
        reviewedBy: actor.id,
        reviewedAt: now,
        reviewNote: data.note,
        completedAt: now,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) {
      return throwConditionalUpdateFailure(tx, id, REVIEWABLE_WORK_ORDER_STATUSES);
    }

    if (before.serviceRecord?.submittedAt === null) {
      await tx.serviceRecord.update({
        where: { workOrderId: id },
        data: { submittedAt: now },
      });
    }

    await tx.workOrderEvent.create({
      data: {
        workOrderId: id,
        action: WORK_ORDER_ACCEPTANCE_EVENT_ACTIONS.approve,
        fromStatus: "PENDING_REVIEW",
        toStatus: "COMPLETED",
        fromAssigneeId: null,
        toAssigneeId: null,
        actorId: actor.id,
        actorNameSnapshot: actorNameSnapshot(actor, "客服"),
        reason: data.note,
        createdAt: now,
      },
    });

    await notifyAssignedUser(tx, before.assigneeId, {
      workOrderId: id,
      title: "工单验收通过",
      content: `${before.orderNo} 已验收通过并完成${data.note ? `：${data.note}` : ""}`,
      createdAt: now,
    });
  });

  return getWorkOrderDetail(actor, id);
}

export async function rejectWorkOrderReview(
  actor: AcceptanceReviewActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<WorkOrderDetail> {
  assertWorkOrderReviewer(actor);
  const id = z.uuid().parse(workOrderId);
  const data = rejectWorkOrderReviewSchema.parse(input);
  const prisma = getPrismaClient();

  await prisma.$transaction(async (tx) => {
    const before = await loadAcceptanceOrderOrThrow(tx, id);
    assertWorkOrderStatus(before.status as WorkOrderStatus, REVIEWABLE_WORK_ORDER_STATUSES);
    assertExpectedVersion(before, data.version);
    assertWorkOrderTransition(before.status as WorkOrderStatus, "IN_SERVICE");

    const updated = await tx.workOrder.updateMany({
      where: { id, status: "PENDING_REVIEW", version: data.version },
      data: {
        status: "IN_SERVICE",
        reviewedBy: actor.id,
        reviewedAt: now,
        reviewNote: data.reason,
        completedAt: null,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) {
      return throwConditionalUpdateFailure(tx, id, REVIEWABLE_WORK_ORDER_STATUSES);
    }

    await tx.workOrderEvent.create({
      data: {
        workOrderId: id,
        action: WORK_ORDER_ACCEPTANCE_EVENT_ACTIONS.reject,
        fromStatus: "PENDING_REVIEW",
        toStatus: "IN_SERVICE",
        fromAssigneeId: null,
        toAssigneeId: null,
        actorId: actor.id,
        actorNameSnapshot: actorNameSnapshot(actor, "客服"),
        reason: data.reason,
        createdAt: now,
      },
    });

    await notifyAssignedUser(tx, before.assigneeId, {
      workOrderId: id,
      title: "工单验收驳回",
      content: `${before.orderNo} 验收驳回：${data.reason}，请补充处理后重新提交验收`,
      createdAt: now,
    });
  });

  return getWorkOrderDetail(actor, id);
}

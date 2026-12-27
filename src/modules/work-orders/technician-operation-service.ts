import { z } from "zod";
import type { Prisma, UserRole } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import { assertWorkOrderOperation } from "./access";
import type { WorkOrderDetail } from "./detail";
import { getWorkOrderDetail } from "./detail-service";
import type { WorkOrderStatus } from "./constants";
import { assertWorkOrderTransition } from "./state-machine";
import { notifyServiceDesk } from "../notifications/work-order-notifications";

export const WORK_ORDER_TECHNICIAN_EVENT_ACTIONS = {
  accept: "TECHNICIAN_ACCEPT",
  startService: "TECHNICIAN_START_SERVICE",
} as const;

export const ACCEPTABLE_WORK_ORDER_STATUSES = ["PENDING_ACCEPT"] as const satisfies readonly WorkOrderStatus[];
export const SERVICE_STARTABLE_WORK_ORDER_STATUSES = ["PENDING_VISIT"] as const satisfies readonly WorkOrderStatus[];

export type TechnicianOperationActor = {
  id: string;
  name: string;
  role: UserRole;
};

export const technicianOperationSchema = z.object({
  version: z.number().int().min(0),
}).strict();

type TechnicianOrderRecord = Prisma.WorkOrderGetPayload<{
  include: {
    events: { select: { toAssigneeId: true } };
  };
}>;

function actorNameSnapshot(actor: TechnicianOperationActor) {
  const name = actor.name.trim();
  return name || "维修人员";
}

function assertExpectedVersion(order: { version: number }, expectedVersion: number) {
  if (order.version !== expectedVersion) {
    throw new ApiError(409, "WORK_ORDER_VERSION_CONFLICT", "工单已被他人修改，请刷新后重试");
  }
}

async function loadOperationOrderOrThrow(tx: Prisma.TransactionClient, id: string): Promise<TechnicianOrderRecord> {
  const order = await tx.workOrder.findUnique({
    where: { id },
    include: {
      events: { select: { toAssigneeId: true } },
    },
  });
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  return order;
}

function previousAssigneeIds(order: TechnicianOrderRecord) {
  return order.events
    .map((event) => event.toAssigneeId)
    .filter((assigneeId): assigneeId is string => Boolean(assigneeId));
}

async function throwConditionalUpdateFailure(
  tx: Prisma.TransactionClient,
  id: string,
  allowedStatuses: readonly WorkOrderStatus[],
  actorId: string,
): Promise<never> {
  const current = await tx.workOrder.findUnique({
    where: { id },
    select: { status: true, assigneeId: true },
  });
  if (!current) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  if (!allowedStatuses.includes(current.status as WorkOrderStatus)) {
    throw new ApiError(409, "INVALID_WORK_ORDER_STATE", "当前工单状态不允许此操作");
  }
  if (current.assigneeId !== actorId) {
    throw new ApiError(403, "WORK_ORDER_OUT_OF_SCOPE", "只有当前负责人可以操作该工单");
  }
  throw new ApiError(409, "WORK_ORDER_VERSION_CONFLICT", "工单已被他人修改，请刷新后重试");
}

async function acceptOrStartService(
  mode: "accept" | "startService",
  actor: TechnicianOperationActor,
  workOrderId: string,
  input: unknown,
  now: Date,
): Promise<WorkOrderDetail> {
  const id = z.uuid().parse(workOrderId);
  const data = technicianOperationSchema.parse(input);
  const allowedStatuses = mode === "accept"
    ? ACCEPTABLE_WORK_ORDER_STATUSES
    : SERVICE_STARTABLE_WORK_ORDER_STATUSES;
  const targetStatus: WorkOrderStatus = mode === "accept" ? "PENDING_VISIT" : "IN_SERVICE";
  const prisma = getPrismaClient();

  await prisma.$transaction(async (tx) => {
    const before = await loadOperationOrderOrThrow(tx, id);
    assertWorkOrderOperation(actor, {
      assigneeId: before.assigneeId,
      previousAssigneeIds: previousAssigneeIds(before),
      status: before.status as WorkOrderStatus,
    }, allowedStatuses);
    assertExpectedVersion(before, data.version);
    assertWorkOrderTransition(before.status as WorkOrderStatus, targetStatus);

    const updated = await tx.workOrder.updateMany({
      where: {
        id,
        status: before.status,
        assigneeId: actor.id,
        version: data.version,
      },
      data: {
        status: targetStatus,
        ...(mode === "accept" ? { acceptedAt: now } : { arrivedAt: now }),
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) {
      return throwConditionalUpdateFailure(tx, id, allowedStatuses, actor.id);
    }

    await tx.workOrderEvent.create({
      data: {
        workOrderId: id,
        action: WORK_ORDER_TECHNICIAN_EVENT_ACTIONS[mode],
        fromStatus: before.status,
        toStatus: targetStatus,
        fromAssigneeId: null,
        toAssigneeId: null,
        actorId: actor.id,
        actorNameSnapshot: actorNameSnapshot(actor),
        reason: null,
        createdAt: now,
      },
    });
    await notifyServiceDesk(tx, {
      workOrderId: id,
      title: mode === "accept" ? "维修员已接单" : "维修员已到场开始服务",
      content: mode === "accept"
        ? `${before.orderNo}：${actorNameSnapshot(actor)} 已接单，等待上门`
        : `${before.orderNo}：${actorNameSnapshot(actor)} 已到场并开始服务`,
      createdAt: now,
    });
  });

  return getWorkOrderDetail(actor, id);
}

export async function acceptWorkOrder(
  actor: TechnicianOperationActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<WorkOrderDetail> {
  return acceptOrStartService("accept", actor, workOrderId, input, now);
}

export async function startWorkOrderService(
  actor: TechnicianOperationActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<WorkOrderDetail> {
  return acceptOrStartService("startService", actor, workOrderId, input, now);
}

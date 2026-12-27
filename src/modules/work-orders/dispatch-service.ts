import { z } from "zod";
import type { Prisma, UserRole } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import { assertWorkOrderDispatcher, assertWorkOrderStatus } from "./access";
import type { WorkOrderDetail } from "./detail";
import { getWorkOrderDetail } from "./detail-service";
import type { WorkOrderStatus } from "./constants";
import { workOrderReadinessIssues } from "./readiness";
import {
  notifyAssignedUser,
  workOrderNotificationTypeLabel,
} from "../notifications/work-order-notifications";

export const WORK_ORDER_DISPATCH_EVENT_ACTIONS = {
  dispatch: "SERVICE_DISPATCH",
  reassign: "SERVICE_REASSIGN",
} as const;

export const DISPATCHABLE_WORK_ORDER_STATUSES = ["PENDING_DISPATCH"] as const satisfies readonly WorkOrderStatus[];
export const REASSIGNABLE_WORK_ORDER_STATUSES = [
  "PENDING_ACCEPT",
  "PENDING_VISIT",
] as const satisfies readonly WorkOrderStatus[];

export type DispatchActor = {
  id: string;
  name: string;
  role: UserRole;
};

export type DispatchTechnicianOption = {
  id: string;
  name: string;
  username: string;
  workerType: "INTERNAL" | "OUTSOURCED" | null;
};

const optionalReasonSchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z.union([
    z.literal(""),
    z.string().max(500, "说明不能超过 500 个字符"),
  ]).nullable().optional(),
).transform((value): string | null => (value ? value : null));

export const assignWorkOrderSchema = z.object({
  version: z.number().int().min(0),
  technicianId: z.uuid(),
  reason: optionalReasonSchema,
}).strict();

type DispatchOrderRecord = Prisma.WorkOrderGetPayload<{
  include: { device: { include: { store: true } } };
}>;

function actorNameSnapshot(actor: DispatchActor) {
  const name = actor.name.trim();
  return name || "客服";
}

function assertExpectedVersion(order: { version: number }, expectedVersion: number) {
  if (order.version !== expectedVersion) {
    throw new ApiError(409, "WORK_ORDER_VERSION_CONFLICT", "工单已被他人修改，请刷新后重试");
  }
}

async function loadDispatchOrderOrThrow(tx: Prisma.TransactionClient, id: string): Promise<DispatchOrderRecord> {
  const order = await tx.workOrder.findUnique({
    where: { id },
    include: { device: { include: { store: true } } },
  });
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  return order;
}

async function loadActiveTechnician(tx: Prisma.TransactionClient, technicianId: string) {
  const technician = await tx.user.findUnique({
    where: { id: technicianId },
    select: { id: true, name: true, username: true, role: true, status: true },
  });
  if (!technician || technician.role !== "TECHNICIAN") {
    throw new ApiError(404, "TECHNICIAN_NOT_FOUND", "维修人员不存在");
  }
  if (technician.status !== "ACTIVE") {
    throw new ApiError(409, "TECHNICIAN_NOT_ACTIVE", "只能分派给启用中的维修人员");
  }
  return technician;
}

async function throwConditionalUpdateFailure(
  tx: Prisma.TransactionClient,
  id: string,
  allowedStatuses: readonly WorkOrderStatus[],
): Promise<never> {
  const current = await tx.workOrder.findUnique({
    where: { id },
    select: { status: true },
  });
  if (!current) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  if (!allowedStatuses.includes(current.status as WorkOrderStatus)) {
    throw new ApiError(409, "INVALID_WORK_ORDER_STATE", "当前工单状态不允许此操作");
  }
  throw new ApiError(409, "WORK_ORDER_VERSION_CONFLICT", "工单已被他人修改，请刷新后重试");
}

export async function listActiveDispatchTechnicians(): Promise<DispatchTechnicianOption[]> {
  const technicians = await getPrismaClient().user.findMany({
    where: { role: "TECHNICIAN", status: "ACTIVE" },
    select: { id: true, name: true, username: true, workerType: true },
    orderBy: [{ name: "asc" }, { username: "asc" }],
  });
  return technicians.map((technician) => ({
    id: technician.id,
    name: technician.name,
    username: technician.username,
    workerType: technician.workerType,
  }));
}

export async function dispatchWorkOrder(
  actor: DispatchActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<WorkOrderDetail> {
  assertWorkOrderDispatcher(actor);
  const id = z.uuid().parse(workOrderId);
  const data = assignWorkOrderSchema.parse(input);
  const prisma = getPrismaClient();

  await prisma.$transaction(async (tx) => {
    const before = await loadDispatchOrderOrThrow(tx, id);
    assertWorkOrderStatus(before.status as WorkOrderStatus, DISPATCHABLE_WORK_ORDER_STATUSES);
    assertExpectedVersion(before, data.version);

    const issues = workOrderReadinessIssues(before);
    if (issues.length > 0) {
      throw new ApiError(
        409,
        "WORK_ORDER_INCOMPLETE",
        `工单资料不完整，不能派单：${issues.join("、")}`,
      );
    }

    const technician = await loadActiveTechnician(tx, data.technicianId);
    const updated = await tx.workOrder.updateMany({
      where: { id, status: "PENDING_DISPATCH", version: data.version },
      data: {
        status: "PENDING_ACCEPT",
        assigneeId: technician.id,
        dispatchedBy: actor.id,
        dispatchedAt: now,
        acceptedAt: null,
        arrivedAt: null,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) {
      return throwConditionalUpdateFailure(tx, id, DISPATCHABLE_WORK_ORDER_STATUSES);
    }

    await tx.workOrderEvent.create({
      data: {
        workOrderId: id,
        action: WORK_ORDER_DISPATCH_EVENT_ACTIONS.dispatch,
        fromStatus: before.status,
        toStatus: "PENDING_ACCEPT",
        fromAssigneeId: before.assigneeId,
        toAssigneeId: technician.id,
        actorId: actor.id,
        actorNameSnapshot: actorNameSnapshot(actor),
        reason: data.reason,
        createdAt: now,
      },
    });
    await notifyAssignedUser(tx, technician.id, {
      workOrderId: id,
      title: "新工单待接单",
      content: `${before.orderNo}：${workOrderNotificationTypeLabel(before.orderType)}，门店 ${before.storeNameInput}，已分派给你，请及时接单`,
      createdAt: now,
    });
  });

  return getWorkOrderDetail(actor, id);
}

export async function reassignWorkOrder(
  actor: DispatchActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<WorkOrderDetail> {
  assertWorkOrderDispatcher(actor);
  const id = z.uuid().parse(workOrderId);
  const data = assignWorkOrderSchema.parse(input);
  const prisma = getPrismaClient();

  await prisma.$transaction(async (tx) => {
    const before = await loadDispatchOrderOrThrow(tx, id);
    assertWorkOrderStatus(before.status as WorkOrderStatus, REASSIGNABLE_WORK_ORDER_STATUSES);
    assertExpectedVersion(before, data.version);
    if (!before.assigneeId) {
      throw new ApiError(409, "WORK_ORDER_NOT_ASSIGNED", "工单尚未分派，不能改派");
    }
    if (before.assigneeId === data.technicianId) {
      throw new ApiError(409, "WORK_ORDER_ASSIGNEE_UNCHANGED", "目标维修人员已是当前负责人");
    }

    const technician = await loadActiveTechnician(tx, data.technicianId);
    const updated = await tx.workOrder.updateMany({
      where: { id, status: before.status, version: data.version },
      data: {
        status: "PENDING_ACCEPT",
        assigneeId: technician.id,
        dispatchedBy: actor.id,
        dispatchedAt: now,
        acceptedAt: null,
        arrivedAt: null,
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) {
      return throwConditionalUpdateFailure(tx, id, REASSIGNABLE_WORK_ORDER_STATUSES);
    }

    await tx.workOrderEvent.create({
      data: {
        workOrderId: id,
        action: WORK_ORDER_DISPATCH_EVENT_ACTIONS.reassign,
        fromStatus: before.status,
        toStatus: "PENDING_ACCEPT",
        fromAssigneeId: before.assigneeId,
        toAssigneeId: technician.id,
        actorId: actor.id,
        actorNameSnapshot: actorNameSnapshot(actor),
        reason: data.reason,
        createdAt: now,
      },
    });
    await notifyAssignedUser(tx, technician.id, {
      workOrderId: id,
      title: "工单已改派给你",
      content: `${before.orderNo}：已改派给你，请重新接单`,
      createdAt: now,
    });
    if (before.assigneeId) {
      await notifyAssignedUser(tx, before.assigneeId, {
        workOrderId: id,
        title: "工单已改派",
        content: `${before.orderNo}：已改派给 ${technician.name}，你仅可查看`,
        createdAt: now,
      });
    }
  });

  return getWorkOrderDetail(actor, id);
}

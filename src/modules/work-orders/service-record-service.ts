import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma, UserRole } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import { assertWorkOrderOperation } from "./access";
import type { WorkOrderDetail } from "./detail";
import { getWorkOrderDetail } from "./detail-service";
import type { WorkOrderStatus } from "./constants";
import {
  saveServiceRecordSchema,
  validateServiceRecordContent,
  type ServiceRecordOrderType,
} from "./service-record";

export const SERVICE_RECORD_EDITABLE_STATUSES: readonly WorkOrderStatus[] = ["IN_SERVICE"];

export type ServiceRecordActor = {
  id: string;
  name: string;
  role: UserRole;
};

type ServiceRecordOrder = Prisma.WorkOrderGetPayload<{
  include: { events: { select: { toAssigneeId: true } } };
}>;

function previousAssigneeIds(order: ServiceRecordOrder) {
  return order.events
    .map((event) => event.toAssigneeId)
    .filter((assigneeId): assigneeId is string => Boolean(assigneeId));
}

async function loadOrderOrThrow(tx: Prisma.TransactionClient, id: string): Promise<ServiceRecordOrder> {
  const order = await tx.workOrder.findUnique({
    where: { id },
    include: { events: { select: { toAssigneeId: true } } },
  });
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  return order;
}

async function throwConditionalUpdateFailure(
  tx: Prisma.TransactionClient,
  id: string,
  actorId: string,
): Promise<never> {
  const current = await tx.workOrder.findUnique({
    where: { id },
    select: { status: true, assigneeId: true },
  });
  if (!current) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  if (!SERVICE_RECORD_EDITABLE_STATUSES.includes(current.status as WorkOrderStatus)) {
    throw new ApiError(409, "INVALID_WORK_ORDER_STATE", "当前工单状态不允许此操作");
  }
  if (current.assigneeId !== actorId) {
    throw new ApiError(403, "WORK_ORDER_OUT_OF_SCOPE", "只有当前负责人可以操作该工单");
  }
  throw new ApiError(409, "WORK_ORDER_VERSION_CONFLICT", "工单已被他人修改，请刷新后重试");
}

function payloadHash(data: z.infer<typeof saveServiceRecordSchema>) {
  return createHash("sha256").update(JSON.stringify({
    version: data.version,
    result: data.result,
    actualFault: data.actualFault ?? null,
    solution: data.solution ?? null,
    notes: data.notes ?? null,
  })).digest("hex");
}

async function findAppliedRequest(
  tx: Prisma.TransactionClient,
  workOrderId: string,
  technicianId: string,
  idempotencyKey: string,
) {
  return tx.serviceRecordWriteRequest.findUnique({
    where: {
      workOrderId_technicianId_idempotencyKey: {
        workOrderId,
        technicianId,
        idempotencyKey,
      },
    },
  });
}

function assertSameRequest(applied: { payloadHash: string }, hash: string) {
  if (applied.payloadHash !== hash) {
    throw new ApiError(409, "IDEMPOTENCY_KEY_CONFLICT", "该请求幂等键已用于其他服务记录内容，请刷新后重试");
  }
}

export async function saveServiceRecord(
  actor: ServiceRecordActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<WorkOrderDetail> {
  const id = z.uuid().parse(workOrderId);
  const data = saveServiceRecordSchema.parse(input);
  const hash = payloadHash(data);
  const prisma = getPrismaClient();

  await prisma.$transaction(async (tx) => {
    const before = await loadOrderOrThrow(tx, id);
    if (data.idempotencyKey) {
      const applied = await findAppliedRequest(tx, id, actor.id, data.idempotencyKey);
      if (applied) {
        assertSameRequest(applied, hash);
        return;
      }
    }
    assertWorkOrderOperation(actor, {
      assigneeId: before.assigneeId,
      previousAssigneeIds: previousAssigneeIds(before),
      status: before.status as WorkOrderStatus,
    }, SERVICE_RECORD_EDITABLE_STATUSES);
    if (before.version !== data.version) {
      throw new ApiError(409, "WORK_ORDER_VERSION_CONFLICT", "工单已被他人修改，请刷新后重试");
    }

    const content = validateServiceRecordContent(before.orderType as ServiceRecordOrderType, data);
    const updated = await tx.workOrder.updateMany({
      where: {
        id,
        status: "IN_SERVICE",
        assigneeId: actor.id,
        version: data.version,
      },
      data: {
        version: { increment: 1 },
        updatedAt: now,
      },
    });
    if (updated.count === 0) {
      if (data.idempotencyKey) {
        const applied = await findAppliedRequest(tx, id, actor.id, data.idempotencyKey);
        if (applied) {
          assertSameRequest(applied, hash);
          return;
        }
      }
      return throwConditionalUpdateFailure(tx, id, actor.id);
    }

    if (data.idempotencyKey) {
      await tx.serviceRecordWriteRequest.create({
        data: {
          workOrderId: id,
          technicianId: actor.id,
          idempotencyKey: data.idempotencyKey,
          payloadHash: hash,
          createdAt: now,
        },
      });
    }

    await tx.serviceRecord.upsert({
      where: { workOrderId: id },
      create: {
        workOrderId: id,
        technicianId: actor.id,
        result: content.result,
        actualFault: content.actualFault,
        solution: content.solution,
        notes: content.notes,
        startedAt: before.arrivedAt ?? now,
        submittedAt: null,
        createdAt: now,
        updatedAt: now,
      },
      update: {
        result: content.result,
        actualFault: content.actualFault,
        solution: content.solution,
        notes: content.notes,
        updatedAt: now,
      },
    });

    await tx.serviceRecordDraft.deleteMany({
      where: { workOrderId: id, technicianId: actor.id },
    });
  });

  return getWorkOrderDetail(actor, id);
}

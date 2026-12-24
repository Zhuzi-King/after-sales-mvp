import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import { assertWorkOrderOperation } from "./access";
import type { WorkOrderStatus } from "./constants";
import {
  saveServiceRecordDraftSchema,
  type ServiceRecordDraftView,
} from "./service-record";
import {
  SERVICE_RECORD_EDITABLE_STATUSES,
  type ServiceRecordActor,
} from "./service-record-service";

type DraftRow = Prisma.ServiceRecordDraftGetPayload<Record<string, never>>;

type DraftOrder = Prisma.WorkOrderGetPayload<{
  include: { events: { select: { toAssigneeId: true } } };
}>;

function previousAssigneeIds(order: DraftOrder) {
  return order.events
    .map((event) => event.toAssigneeId)
    .filter((assigneeId): assigneeId is string => Boolean(assigneeId));
}

function toDraftView(row: DraftRow): ServiceRecordDraftView {
  return {
    result: row.result,
    actualFault: row.actualFault,
    solution: row.solution,
    notes: row.notes,
    clientRevision: row.clientRevision,
    workOrderVersion: row.workOrderVersion,
    updatedAt: row.updatedAt.toISOString(),
  };
}

function sameContent(row: DraftRow, data: z.infer<typeof saveServiceRecordDraftSchema>) {
  return row.result === data.result
    && (row.actualFault ?? null) === data.actualFault
    && (row.solution ?? null) === data.solution
    && (row.notes ?? null) === data.notes;
}

async function loadEditableOrder(actor: ServiceRecordActor, id: string): Promise<DraftOrder> {
  const order = await getPrismaClient().workOrder.findUnique({
    where: { id },
    include: { events: { select: { toAssigneeId: true } } },
  });
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  assertWorkOrderOperation(actor, {
    assigneeId: order.assigneeId,
    previousAssigneeIds: previousAssigneeIds(order),
    status: order.status as WorkOrderStatus,
  }, SERVICE_RECORD_EDITABLE_STATUSES);
  return order;
}

export async function getServiceRecordDraft(
  actor: ServiceRecordActor,
  workOrderId: string,
): Promise<ServiceRecordDraftView | null> {
  const id = z.uuid().parse(workOrderId);
  const order = await loadEditableOrder(actor, id);
  const draft = await getPrismaClient().serviceRecordDraft.findUnique({
    where: { workOrderId: id },
  });
  if (!draft || draft.technicianId !== actor.id) return null;
  if (draft.workOrderVersion !== order.version) return null;
  return toDraftView(draft);
}

export type SaveServiceRecordDraftResult = {
  draft: ServiceRecordDraftView;
  applied: boolean;
};

export async function saveServiceRecordDraft(
  actor: ServiceRecordActor,
  workOrderId: string,
  input: unknown,
  now = new Date(),
): Promise<SaveServiceRecordDraftResult> {
  const id = z.uuid().parse(workOrderId);
  const data = saveServiceRecordDraftSchema.parse(input);
  const order = await loadEditableOrder(actor, id);
  if (order.version !== data.workOrderVersion) {
    throw new ApiError(409, "DRAFT_VERSION_CONFLICT", "工单已更新，请刷新页面后重新编辑草稿");
  }
  const prisma = getPrismaClient();

  for (let attempt = 0; attempt < 4; attempt += 1) {
    const existing = await prisma.serviceRecordDraft.findUnique({ where: { workOrderId: id } });
    if (!existing) {
      try {
        const created = await prisma.serviceRecordDraft.create({
          data: {
            workOrderId: id,
            technicianId: actor.id,
            result: data.result,
            actualFault: data.actualFault,
            solution: data.solution,
            notes: data.notes,
            clientRevision: data.clientRevision,
            workOrderVersion: data.workOrderVersion,
            createdAt: now,
            updatedAt: now,
          },
        });
        return { draft: toDraftView(created), applied: true };
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
          continue;
        }
        throw error;
      }
    }

    if (existing.technicianId !== actor.id || existing.workOrderVersion !== data.workOrderVersion) {
      const replaced = await prisma.serviceRecordDraft.updateMany({
        where: {
          id: existing.id,
          technicianId: existing.technicianId,
          clientRevision: existing.clientRevision,
        },
        data: {
          technicianId: actor.id,
          result: data.result,
          actualFault: data.actualFault,
          solution: data.solution,
          notes: data.notes,
          clientRevision: data.clientRevision,
          workOrderVersion: data.workOrderVersion,
          updatedAt: now,
        },
      });
      if (replaced.count === 1) {
        return {
          draft: {
            result: data.result,
            actualFault: data.actualFault,
            solution: data.solution,
            notes: data.notes,
            clientRevision: data.clientRevision,
            workOrderVersion: data.workOrderVersion,
            updatedAt: now.toISOString(),
          },
          applied: true,
        };
      }
      continue;
    }

    if (data.clientRevision < existing.clientRevision) {
      return { draft: toDraftView(existing), applied: false };
    }
    if (data.clientRevision === existing.clientRevision) {
      if (sameContent(existing, data)) return { draft: toDraftView(existing), applied: true };
      throw new ApiError(409, "DRAFT_REVISION_CONFLICT", "草稿已在其他页面更新，请刷新后重试");
    }

    const updated = await prisma.serviceRecordDraft.updateMany({
      where: {
        id: existing.id,
        technicianId: actor.id,
        clientRevision: existing.clientRevision,
      },
      data: {
        result: data.result,
        actualFault: data.actualFault,
        solution: data.solution,
        notes: data.notes,
        clientRevision: data.clientRevision,
        workOrderVersion: data.workOrderVersion,
        updatedAt: now,
      },
    });
    if (updated.count === 1) {
      return {
        draft: {
          result: data.result,
          actualFault: data.actualFault,
          solution: data.solution,
          notes: data.notes,
          clientRevision: data.clientRevision,
          workOrderVersion: data.workOrderVersion,
          updatedAt: now.toISOString(),
        },
        applied: true,
      };
    }
  }

  throw new ApiError(409, "DRAFT_REVISION_CONFLICT", "草稿正在更新，请稍后重试");
}

import type { Prisma } from "../../generated/prisma/client";
import { getPrismaClient } from "../../lib/prisma";
import { assertPermission, type PolicyUser } from "../auth/permissions";
import {
  WORK_ORDER_SOURCE_LABELS,
  type WorkOrderSourceCode,
  type WorkOrderStatus,
} from "../work-orders/constants";
import {
  WORK_ORDER_SOURCE_ORDER,
  emptyWorkOrderReportStatusRows,
  workOrderReportQuerySchema,
  type WorkOrderReport,
  type WorkOrderReportAssigneeRow,
  type WorkOrderReportSourceRow,
  type WorkOrderReportStatusRow,
  type WorkOrderReportStoreRow,
} from "./work-order-report";

function dayStartUtc(date: string) {
  return new Date(`${date}T00:00:00.000+08:00`);
}

function nextDayStartUtc(date: string) {
  return new Date(dayStartUtc(date).getTime() + 24 * 60 * 60 * 1000);
}

function buildWorkOrderReportWhere(query: { dateFrom?: string; dateTo?: string }): Prisma.WorkOrderWhereInput {
  if (!query.dateFrom && !query.dateTo) return {};
  return {
    createdAt: {
      ...(query.dateFrom ? { gte: dayStartUtc(query.dateFrom) } : {}),
      ...(query.dateTo ? { lt: nextDayStartUtc(query.dateTo) } : {}),
    },
  };
}

export async function getWorkOrderReport(
  user: PolicyUser,
  input: unknown = {},
  now = new Date(),
): Promise<WorkOrderReport> {
  assertPermission(user, "reports:read");
  const query = workOrderReportQuerySchema.parse(input);
  const where = buildWorkOrderReportWhere(query);
  const prisma = getPrismaClient();

  const [total, statusGroups, sourceGroups, assigneeGroups, storeGroups] = await Promise.all([
    prisma.workOrder.count({ where }),
    prisma.workOrder.groupBy({
      by: ["status"],
      where,
      _count: { _all: true },
    }),
    prisma.workOrder.groupBy({
      by: ["source"],
      where,
      _count: { _all: true },
    }),
    prisma.workOrder.groupBy({
      by: ["assigneeId"],
      where,
      _count: { _all: true },
    }),
    prisma.workOrder.groupBy({
      by: ["storeId"],
      where,
      _count: { _all: true },
    }),
  ]);

  const statusCounts = new Map(statusGroups.map((row) => [row.status as WorkOrderStatus, row._count._all]));
  const byStatus: WorkOrderReportStatusRow[] = emptyWorkOrderReportStatusRows().map((row) => ({
    ...row,
    count: statusCounts.get(row.status) ?? 0,
  }));

  const sourceCounts = new Map(sourceGroups.map((row) => [row.source as WorkOrderSourceCode, row._count._all]));
  const bySource: WorkOrderReportSourceRow[] = WORK_ORDER_SOURCE_ORDER.map((source) => ({
    source,
    label: WORK_ORDER_SOURCE_LABELS[source],
    count: sourceCounts.get(source) ?? 0,
  }));

  const assigneeIds = assigneeGroups
    .map((row) => row.assigneeId)
    .filter((id): id is string => Boolean(id));
  const storeIds = storeGroups
    .map((row) => row.storeId)
    .filter((id): id is string => Boolean(id));

  const [assignees, stores] = await Promise.all([
    assigneeIds.length > 0
      ? prisma.user.findMany({
        where: { id: { in: assigneeIds } },
        select: { id: true, name: true, username: true, workerType: true },
      })
      : Promise.resolve([]),
    storeIds.length > 0
      ? prisma.store.findMany({
        where: { id: { in: storeIds } },
        select: {
          id: true,
          storeCode: true,
          name: true,
          customer: { select: { name: true } },
        },
      })
      : Promise.resolve([]),
  ]);
  const assigneeById = new Map(assignees.map((assignee) => [assignee.id, assignee]));
  const storeById = new Map(stores.map((store) => [store.id, store]));

  const byAssignee: WorkOrderReportAssigneeRow[] = assigneeGroups.map((row) => {
    if (!row.assigneeId) {
      return {
        assigneeId: null,
        label: "未分派",
        username: null,
        workerType: null,
        count: row._count._all,
      };
    }
    const assignee = assigneeById.get(row.assigneeId);
    if (!assignee) {
      return {
        assigneeId: row.assigneeId,
        label: "未知人员",
        username: null,
        workerType: null,
        count: row._count._all,
      };
    }
    const workerType: "INTERNAL" | "OUTSOURCED" | null = assignee.workerType === "OUTSOURCED"
      ? "OUTSOURCED"
      : assignee.workerType === "INTERNAL"
        ? "INTERNAL"
        : null;
    const workerLabel = workerType === "OUTSOURCED" ? "，外包" : workerType === "INTERNAL" ? "，内部" : "";
    return {
      assigneeId: assignee.id,
      label: `${assignee.name}（${assignee.username}${workerLabel}）`,
      username: assignee.username,
      workerType,
      count: row._count._all,
    };
  }).sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, "zh-CN"));

  const byStore: WorkOrderReportStoreRow[] = storeGroups.map((row) => {
    if (!row.storeId) {
      return {
        storeId: null,
        label: "未关联门店",
        storeCode: null,
        customerName: null,
        count: row._count._all,
      };
    }
    const store = storeById.get(row.storeId);
    if (!store) {
      return {
        storeId: row.storeId,
        label: "未知门店",
        storeCode: null,
        customerName: null,
        count: row._count._all,
      };
    }
    return {
      storeId: store.id,
      label: `${store.name}（${store.storeCode}，${store.customer.name}）`,
      storeCode: store.storeCode,
      customerName: store.customer.name,
      count: row._count._all,
    };
  }).sort((left, right) => right.count - left.count || left.label.localeCompare(right.label, "zh-CN"));

  return {
    generatedAt: now.toISOString(),
    filters: {
      dateFrom: query.dateFrom ?? null,
      dateTo: query.dateTo ?? null,
    },
    total,
    byStatus,
    bySource,
    byAssignee,
    byStore,
  };
}

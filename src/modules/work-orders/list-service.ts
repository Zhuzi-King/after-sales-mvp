import type { Prisma } from "../../generated/prisma/client";
import { assertPermission, type PolicyUser } from "../auth/permissions";
import { getPrismaClient } from "../../lib/prisma";
import {
  listWorkOrdersQuerySchema,
  type ListWorkOrdersQuery,
  type WorkOrderListAssignee,
  type WorkOrderListFilterOptions,
  type WorkOrderListItem,
  type WorkOrderListResult,
  type WorkOrderTypeCode,
} from "./list";
import type {
  HandlingMethodCode,
  ServiceTypeCode,
  WorkOrderSourceCode,
  WorkOrderStatus,
} from "./constants";

const workOrderListInclude = {
  customer: { select: { id: true, customerCode: true, name: true } },
  store: { select: { id: true, storeCode: true, name: true } },
  device: { select: { id: true, deviceCode: true, serialNo: true } },
  assignee: {
    select: {
      id: true,
      name: true,
      username: true,
      workerType: true,
      status: true,
    },
  },
} as const satisfies Prisma.WorkOrderInclude;

type WorkOrderListRow = Prisma.WorkOrderGetPayload<{
  include: typeof workOrderListInclude;
}>;

function dayStartUtc(date: string) {
  return new Date(`${date}T00:00:00.000+08:00`);
}

function nextDayStartUtc(date: string) {
  return new Date(dayStartUtc(date).getTime() + 24 * 60 * 60 * 1000);
}

export function buildWorkOrderListWhere(
  user: PolicyUser,
  query: ListWorkOrdersQuery,
): Prisma.WorkOrderWhereInput {
  assertPermission(user, "work-orders:read");
  const conditions: Prisma.WorkOrderWhereInput[] = [];

  if (user.role === "TECHNICIAN") {
    conditions.push({
      OR: [
        { assigneeId: user.id },
        { events: { some: { toAssigneeId: user.id } } },
      ],
    });
  }

  if (query.orderType) conditions.push({ orderType: query.orderType });
  if (query.status) conditions.push({ status: query.status });
  if (query.source) conditions.push({ source: query.source });
  if (query.assigneeId) conditions.push({ assigneeId: query.assigneeId });
  if (query.priority) conditions.push({ priority: query.priority });
  if (query.storeId) conditions.push({ storeId: query.storeId });
  if (query.orderNo) {
    conditions.push({ orderNo: { contains: query.orderNo, mode: "insensitive" } });
  }
  if (query.serialNo) {
    conditions.push({
      OR: [
        { serialNoSnapshot: { contains: query.serialNo, mode: "insensitive" } },
        { device: { is: { serialNo: { contains: query.serialNo, mode: "insensitive" } } } },
      ],
    });
  }
  if (query.dateFrom || query.dateTo) {
    conditions.push({
      createdAt: {
        ...(query.dateFrom ? { gte: dayStartUtc(query.dateFrom) } : {}),
        ...(query.dateTo ? { lt: nextDayStartUtc(query.dateTo) } : {}),
      },
    });
  }

  return conditions.length > 0 ? { AND: conditions } : {};
}

function toWorkOrderListItem(order: WorkOrderListRow): WorkOrderListItem {
  return {
    id: order.id,
    orderNo: order.orderNo,
    orderType: order.orderType as WorkOrderTypeCode,
    source: order.source as WorkOrderSourceCode,
    status: order.status as WorkOrderStatus,
    priority: order.priority,
    serialNoSnapshot: order.serialNoSnapshot,
    productSeries: order.productSeries,
    productModel: order.productModel,
    storeNameInput: order.storeNameInput,
    customer: order.customer,
    store: order.store,
    device: order.device,
    assignee: order.assignee,
    creatorType: order.creatorType,
    creatorNameSnapshot: order.creatorNameSnapshot,
    serviceType: order.serviceType as ServiceTypeCode | null,
    handlingMethod: order.handlingMethod as HandlingMethodCode | null,
    feeAmount: order.feeAmount?.toFixed(2) ?? null,
    expectedVisitAt: order.expectedVisitAt?.toISOString() ?? null,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    version: order.version,
  };
}

export async function listWorkOrders(
  user: PolicyUser,
  input: unknown = {},
): Promise<WorkOrderListResult> {
  const query = listWorkOrdersQuerySchema.parse(input);
  const where = buildWorkOrderListWhere(user, query);
  const prisma = getPrismaClient();
  const [total, orders] = await Promise.all([
    prisma.workOrder.count({ where }),
    prisma.workOrder.findMany({
      where,
      include: workOrderListInclude,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  return {
    workOrders: orders.map(toWorkOrderListItem),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function listWorkOrderFilterOptions(): Promise<WorkOrderListFilterOptions> {
  const prisma = getPrismaClient();
  const [stores, assignees] = await Promise.all([
    prisma.store.findMany({
      select: {
        id: true,
        storeCode: true,
        name: true,
        status: true,
        customer: { select: { id: true, customerCode: true, name: true } },
      },
      orderBy: [{ name: "asc" }, { storeCode: "asc" }],
    }),
    prisma.user.findMany({
      where: { role: "TECHNICIAN" },
      select: {
        id: true,
        name: true,
        username: true,
        workerType: true,
        status: true,
      },
      orderBy: [{ name: "asc" }, { username: "asc" }],
    }),
  ]);
  return {
    stores: stores.map((store) => ({
      id: store.id,
      storeCode: store.storeCode,
      name: store.name,
      status: store.status,
      customer: store.customer,
    })),
    assignees: assignees.map((assignee): WorkOrderListAssignee => ({
      id: assignee.id,
      name: assignee.name,
      username: assignee.username,
      workerType: assignee.workerType,
      status: assignee.status,
    })),
  };
}

import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import { getPrismaClient } from "../../lib/prisma";
import { WORK_ORDER_STATUSES, type WorkOrderSourceCode, type WorkOrderStatus } from "./constants";
import { loadDuplicateHints, duplicateHintFor } from "./duplicate-hints";
import type {
  PendingRepairListResult,
  PendingRepairOrder,
  PendingRepairSnapshotChecks,
} from "./pending-review";
import { normalizeSerialNoForMatch } from "./public-report";

function isValidDateOnly(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const optionalDateOnly = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式必须为 YYYY-MM-DD")
    .refine(isValidDateOnly, "日期必须为有效日期")
    .optional(),
);

const optionalSerialNo = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string().max(100, "SN 查询不能超过 100 个字符").optional(),
);

export const pendingRepairListQuerySchema = z.object({
  status: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() || undefined : value),
    z.enum(WORK_ORDER_STATUSES).optional(),
  ),
  serialNo: optionalSerialNo,
  dateFrom: optionalDateOnly,
  dateTo: optionalDateOnly,
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
}).superRefine((value, context) => {
  if (value.dateFrom && value.dateTo && value.dateTo < value.dateFrom) {
    context.addIssue({
      code: "custom",
      path: ["dateTo"],
      message: "结束日期不能早于开始日期",
    });
  }
});

function dayStartUtc(date: string) {
  return new Date(`${date}T00:00:00.000+08:00`);
}

function nextDayStartUtc(date: string) {
  const start = dayStartUtc(date);
  return new Date(start.getTime() + 24 * 60 * 60 * 1000);
}

const pendingOrderInclude = {
  device: {
    select: {
      id: true,
      deviceCode: true,
      serialNo: true,
      brand: true,
      productSeries: true,
      model: true,
      status: true,
      store: {
        select: {
          id: true,
          storeCode: true,
          name: true,
          address: true,
          status: true,
          customer: {
            select: {
              id: true,
              customerCode: true,
              name: true,
              status: true,
            },
          },
        },
      },
    },
  },
  _count: { select: { attachments: true } },
} as const satisfies Prisma.WorkOrderInclude;

type PendingOrderRow = Prisma.WorkOrderGetPayload<{
  include: typeof pendingOrderInclude;
}>;

function snapshotChecksFor(order: PendingOrderRow): PendingRepairSnapshotChecks | null {
  const device = order.device;
  if (!device) return null;
  return {
    storeNameMatches: order.storeNameInput.trim() === device.store.name.trim(),
    serviceAddressMatches: order.serviceAddress.trim() === device.store.address.trim(),
    productSeriesMatches: (order.productSeries ?? "").trim() === device.productSeries.trim(),
    productModelMatches: (order.productModel ?? "").trim() === (device.model ?? "").trim(),
  };
}

function toPendingRepairOrder(order: PendingOrderRow, relatedOrders: Parameters<typeof duplicateHintFor>[0]): PendingRepairOrder {
  const device = order.device;
  const snStatus = device ? (device.status === "ACTIVE" ? "MATCHED_ACTIVE" : "MATCHED_RETIRED") : "UNMATCHED";
  return {
    id: order.id,
    orderNo: order.orderNo,
    orderType: order.orderType,
    source: order.source as WorkOrderSourceCode,
    status: order.status as WorkOrderStatus,
    priority: order.priority,
    creatorType: order.creatorType,
    creatorNameSnapshot: order.creatorNameSnapshot,
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
    version: order.version,
    contactName: order.contactName,
    contactPhone: order.contactPhone,
    storeNameInput: order.storeNameInput,
    serviceAddress: order.serviceAddress,
    serialNoSnapshot: order.serialNoSnapshot,
    normalizedSerialNo: normalizeSerialNoForMatch(order.serialNoSnapshot),
    productSeries: order.productSeries,
    productModel: order.productModel,
    faultDescription: order.faultDescription,
    expectedVisitAt: order.expectedVisitAt?.toISOString() ?? null,
    serviceType: order.serviceType,
    handlingMethod: order.handlingMethod,
    feeAmount: order.feeAmount?.toFixed(2) ?? null,
    confirmedAt: order.confirmedAt?.toISOString() ?? null,
    cancelType: order.cancelType,
    cancelReason: order.cancelReason,
    customerId: order.customerId,
    storeId: order.storeId,
    deviceId: order.deviceId,
    snStatus,
    device: device
      ? {
        id: device.id,
        deviceCode: device.deviceCode,
        serialNo: device.serialNo,
        brand: device.brand,
        productSeries: device.productSeries,
        model: device.model,
        status: device.status,
        store: {
          id: device.store.id,
          storeCode: device.store.storeCode,
          name: device.store.name,
          address: device.store.address,
          status: device.store.status,
          customer: {
            id: device.store.customer.id,
            customerCode: device.store.customer.customerCode,
            name: device.store.customer.name,
            status: device.store.customer.status,
          },
        },
      }
      : null,
    snapshotChecks: snapshotChecksFor(order),
    photoCount: order._count.attachments,
    duplicateHint: duplicateHintFor(relatedOrders),
  };
}

export async function listPendingRepairOrders(input: unknown = {}): Promise<PendingRepairListResult> {
  const query = pendingRepairListQuerySchema.parse(input);
  const where: Prisma.WorkOrderWhereInput = { source: "CUSTOMER_QR" };
  if (query.status) where.status = query.status;
  if (query.serialNo) {
    where.OR = [
      { serialNoSnapshot: { contains: query.serialNo, mode: "insensitive" } },
      { device: { is: { serialNo: { contains: query.serialNo, mode: "insensitive" } } } },
    ];
  }
  if (query.dateFrom || query.dateTo) {
    where.createdAt = {
      ...(query.dateFrom ? { gte: dayStartUtc(query.dateFrom) } : {}),
      ...(query.dateTo ? { lt: nextDayStartUtc(query.dateTo) } : {}),
    };
  }

  const prisma = getPrismaClient();
  const [total, orders] = await Promise.all([
    prisma.workOrder.count({ where }),
    prisma.workOrder.findMany({
      where,
      include: pendingOrderInclude,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);

  const hints = await loadDuplicateHints(orders);
  return {
    workOrders: orders.map((order) => toPendingRepairOrder(order, hints.get(order.id) ?? [])),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function getPendingRepairOrder(id: string): Promise<PendingRepairOrder | null> {
  const order = await getPrismaClient().workOrder.findUnique({
    where: { id },
    include: pendingOrderInclude,
  });
  if (!order) return null;
  const hints = await loadDuplicateHints([order]);
  return toPendingRepairOrder(order, hints.get(order.id) ?? []);
}

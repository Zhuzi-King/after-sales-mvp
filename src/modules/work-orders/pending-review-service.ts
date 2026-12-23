import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import { getPrismaClient } from "../../lib/prisma";
import { WORK_ORDER_STATUSES, type WorkOrderSourceCode, type WorkOrderStatus } from "./constants";
import type {
  PendingRepairDuplicateHint,
  PendingRepairListResult,
  PendingRepairMatchReason,
  PendingRepairOrder,
  PendingRepairRelatedOrder,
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

type RawRelatedOrder = {
  id: string;
  order_no: string;
  status: WorkOrderStatus;
  source: WorkOrderSourceCode;
  device_id: string | null;
  normalized_serial: string;
  created_at: Date;
};

type PendingOrderRow = Prisma.WorkOrderGetPayload<{
  include: {
    device: {
      select: {
        id: true;
        deviceCode: true;
        serialNo: true;
        brand: true;
        productSeries: true;
        model: true;
        status: true;
        store: {
          select: {
            id: true;
            storeCode: true;
            name: true;
            address: true;
            status: true;
            customer: {
              select: {
                id: true;
                customerCode: true;
                name: true;
                status: true;
              };
            };
          };
        };
      };
    };
    _count: { select: { attachments: true } };
  };
}>;

async function loadDuplicateHints(orders: Array<{ id: string; serialNoSnapshot: string; deviceId: string | null }>) {
  const hints = new Map<string, PendingRepairRelatedOrder[]>();
  if (orders.length === 0) return hints;

  const normalizedSerials = [...new Set(orders.map((order) => normalizeSerialNoForMatch(order.serialNoSnapshot)))];
  const deviceIds = [...new Set(orders.map((order) => order.deviceId).filter((id): id is string => id !== null))];
  const prisma = getPrismaClient();
  const candidates = deviceIds.length > 0
    ? await prisma.$queryRaw<RawRelatedOrder[]>`
      SELECT id, order_no, status, source, device_id, created_at,
             upper(btrim(serial_no_snapshot)) AS normalized_serial
      FROM work_orders
      WHERE status NOT IN ('COMPLETED', 'CANCELLED')
        AND (
          upper(btrim(serial_no_snapshot)) = ANY(${normalizedSerials}::text[])
          OR device_id = ANY(${deviceIds}::uuid[])
        )
    `
    : await prisma.$queryRaw<RawRelatedOrder[]>`
      SELECT id, order_no, status, source, device_id, created_at,
             upper(btrim(serial_no_snapshot)) AS normalized_serial
      FROM work_orders
      WHERE status NOT IN ('COMPLETED', 'CANCELLED')
        AND upper(btrim(serial_no_snapshot)) = ANY(${normalizedSerials}::text[])
    `;

  for (const order of orders) {
    const normalizedSerialNo = normalizeSerialNoForMatch(order.serialNoSnapshot);
    const relatedOrders = candidates
      .filter((candidate) => candidate.id !== order.id)
      .map((candidate) => {
        const matchReasons: PendingRepairMatchReason[] = [];
        if (candidate.normalized_serial === normalizedSerialNo) matchReasons.push("SAME_SERIAL_NO");
        if (order.deviceId !== null && candidate.device_id === order.deviceId) matchReasons.push("SAME_DEVICE");
        return { candidate, matchReasons };
      })
      .filter(({ matchReasons }) => matchReasons.length > 0)
      .map(({ candidate, matchReasons }) => ({
        workOrderId: candidate.id,
        orderNo: candidate.order_no,
        status: candidate.status,
        source: candidate.source,
        createdAt: candidate.created_at.toISOString(),
        matchReasons,
      }))
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt) || left.orderNo.localeCompare(right.orderNo));
    hints.set(order.id, relatedOrders);
  }
  return hints;
}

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

function duplicateHintFor(relatedOrders: PendingRepairRelatedOrder[]): PendingRepairDuplicateHint {
  return {
    suspected: relatedOrders.length > 0,
    sameSerialNo: relatedOrders.some((order) => order.matchReasons.includes("SAME_SERIAL_NO")),
    sameDevice: relatedOrders.some((order) => order.matchReasons.includes("SAME_DEVICE")),
    relatedOrders,
  };
}

function toPendingRepairOrder(order: PendingOrderRow, relatedOrders: PendingRepairRelatedOrder[]): PendingRepairOrder {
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
      include: {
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
      },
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

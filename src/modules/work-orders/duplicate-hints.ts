import { getPrismaClient } from "../../lib/prisma";
import type { WorkOrderSourceCode, WorkOrderStatus } from "./constants";
import { normalizeSerialNoForMatch } from "./public-report";

export type WorkOrderDuplicateMatchReason = "SAME_SERIAL_NO" | "SAME_DEVICE";

export type WorkOrderDuplicateRelatedOrder = {
  workOrderId: string;
  orderNo: string;
  status: WorkOrderStatus;
  source: WorkOrderSourceCode;
  createdAt: string;
  matchReasons: WorkOrderDuplicateMatchReason[];
};

export type WorkOrderDuplicateHint = {
  suspected: boolean;
  sameSerialNo: boolean;
  sameDevice: boolean;
  relatedOrders: WorkOrderDuplicateRelatedOrder[];
};

type RawRelatedOrder = {
  id: string;
  order_no: string;
  status: WorkOrderStatus;
  source: WorkOrderSourceCode;
  device_id: string | null;
  normalized_serial: string;
  created_at: Date;
};

export type DuplicateHintOrderInput = {
  id: string;
  serialNoSnapshot: string;
  deviceId: string | null;
};

export async function loadDuplicateHints(orders: DuplicateHintOrderInput[]) {
  const hints = new Map<string, WorkOrderDuplicateRelatedOrder[]>();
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
        const matchReasons: WorkOrderDuplicateMatchReason[] = [];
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

export function duplicateHintFor(relatedOrders: WorkOrderDuplicateRelatedOrder[]): WorkOrderDuplicateHint {
  return {
    suspected: relatedOrders.length > 0,
    sameSerialNo: relatedOrders.some((order) => order.matchReasons.includes("SAME_SERIAL_NO")),
    sameDevice: relatedOrders.some((order) => order.matchReasons.includes("SAME_DEVICE")),
    relatedOrders,
  };
}

export async function getDuplicateHintForWorkOrder(order: DuplicateHintOrderInput): Promise<WorkOrderDuplicateHint> {
  const hints = await loadDuplicateHints([order]);
  return duplicateHintFor(hints.get(order.id) ?? []);
}

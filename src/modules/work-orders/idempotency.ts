import { z } from "zod";
import { ApiError } from "../../lib/api";

export const WORK_ORDER_IDEMPOTENCY_LOCK_PREFIX = "after-sales-mvp:work-order-idempotency";

export const workOrderIdempotencyKeySchema = z.string()
  .trim()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    "幂等键格式无效",
  )
  .transform((value) => value.toLowerCase());

type IdempotencyTx = {
  workOrder: {
    findUnique: (args: {
      where: { idempotencyKey: string };
      select: { id: true; orderNo: true; source: true; createdBy: true };
    }) => Promise<{
      id: string;
      orderNo: string;
      source: string;
      createdBy: string | null;
    } | null>;
  };
};

type AdlockTx = {
  $queryRaw: (query: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;
};

export async function lockWorkOrderIdempotency(tx: AdlockTx, idempotencyKey: string) {
  const lockKey = `${WORK_ORDER_IDEMPOTENCY_LOCK_PREFIX}:${idempotencyKey}`;
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0::bigint)) IS NULL AS locked`;
}

export async function findWorkOrderByIdempotencyKey(
  client: IdempotencyTx,
  idempotencyKey: string,
) {
  return client.workOrder.findUnique({
    where: { idempotencyKey },
    select: { id: true, orderNo: true, source: true, createdBy: true },
  });
}

export function assertWorkOrderIdempotencyOwnership(
  existing: { source: string; createdBy: string | null },
  expected: { source: string; createdBy: string | null },
) {
  if (existing.source !== expected.source || existing.createdBy !== expected.createdBy) {
    throw new ApiError(409, "IDEMPOTENCY_KEY_CONFLICT", "该幂等键已被其他建单请求使用");
  }
}

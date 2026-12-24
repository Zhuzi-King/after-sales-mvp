import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole, UserStatus, WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import { dispatchWorkOrder, reassignWorkOrder } from "../../src/modules/work-orders/dispatch-service";
import { getWorkOrderDetail } from "../../src/modules/work-orders/detail-service";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";
import {
  acceptWorkOrder,
  startWorkOrderService,
} from "../../src/modules/work-orders/technician-operation-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T34${randomUUID().slice(0, 8).toUpperCase()}`;
const workOrderIds = new Set<string>();
const actorIds: string[] = [];

type TestActor = PolicyUser & {
  name: string;
  workerType: WorkerType | null;
  status: UserStatus;
};

async function createActor(
  role: UserRole,
  options: { name?: string; workerType?: WorkerType; status?: UserStatus } = {},
): Promise<TestActor> {
  const id = randomUUID();
  const name = options.name ?? `${prefix}-${role}`;
  const workerType = role === "TECHNICIAN" ? (options.workerType ?? "INTERNAL") : null;
  const status = options.status ?? "ACTIVE";
  await db.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, created_at, updated_at)
     VALUES ($1, $2, 'test-hash', $3, $4::"UserRole", $5, $6::"UserStatus", 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [id, `wo-operation-test-${randomUUID()}`, name, role, workerType, status],
  );
  actorIds.push(id);
  return { id, name, role, workerType, status };
}

async function createBase(actorId: string, suffix: string) {
  const customer = await createCustomer(actorId, {
    customerCode: `${prefix}-CUST-${suffix}`,
    name: `${prefix}-客户-${suffix}`,
  });
  const store = await createStore(actorId, {
    customerId: customer.id,
    storeCode: `${prefix}-STORE-${suffix}`,
    name: `${prefix}-门店-${suffix}`,
    address: `${prefix}-地址-${suffix}`,
  });
  const device = await createDevice(actorId, {
    storeId: store.id,
    deviceCode: `${prefix}-DEV-${suffix}`,
    serialNo: `${prefix}-${suffix}-SN`,
    productSeries: `${prefix}-系列-${suffix}`,
    model: `${prefix}-型号-${suffix}`,
  });
  return { customer, store, device };
}

function actorPayload(actor: TestActor) {
  return { id: actor.id, name: actor.name, role: actor.role };
}

function manualInput(
  base: { customer: { id: string }; store: { id: string }; device: { id: string } },
  overrides: Record<string, unknown> = {},
) {
  return {
    idempotencyKey: randomUUID(),
    orderType: "REPAIR",
    customerId: base.customer.id,
    storeId: base.store.id,
    deviceId: base.device.id,
    contactName: `${prefix}-联系人`,
    contactPhone: "13800003400",
    storeNameInput: `${prefix}-门店快照`,
    serviceAddress: `${prefix}-地址快照`,
    faultDescription: `${prefix}-任务说明`,
    expectedVisitAt: "2026-12-28T09:30",
    priority: "NORMAL",
    serviceType: "IN_WARRANTY",
    handlingMethod: "ONSITE",
    feeAmount: null,
    ...overrides,
  };
}

async function createManualOrder(actor: TestActor, base: Parameters<typeof manualInput>[0], now: Date) {
  const order = await createManualWorkOrder(actorPayload(actor), manualInput(base), now);
  workOrderIds.add(order.id);
  return order;
}

async function dispatchTo(orderId: string, technician: TestActor, service: TestActor, now: Date) {
  return dispatchWorkOrder(
    actorPayload(service),
    orderId,
    { version: 0, technicianId: technician.id },
    now,
  );
}

async function expectApiError(
  promise: Promise<unknown>,
  status: number,
  code: string,
  messageIncludes?: string,
) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(status);
    expect(apiError.code).toBe(code);
    if (messageIncludes) expect(apiError.message).toContain(messageIncludes);
    return apiError;
  }
  throw new Error(`Expected ApiError ${status} ${code}`);
}

describe("work order accept, arrival and service start", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await db.connect();
  });

  afterEach(async () => {
    const ids = [...workOrderIds];
    if (ids.length > 0) {
      await db.query("DELETE FROM attachments WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM work_order_events WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM work_orders WHERE id = ANY($1::uuid[])", [ids]);
      workOrderIds.clear();
    }
    if (actorIds.length > 0) {
      await db.query("DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])", [actorIds]);
    }
    await db.query("DELETE FROM devices WHERE device_code LIKE $1 OR serial_no LIKE $1", [`${prefix}%`]);
    await db.query("DELETE FROM stores WHERE store_code LIKE $1", [`${prefix}%`]);
    await db.query("DELETE FROM customers WHERE customer_code LIKE $1", [`${prefix}%`]);
    if (actorIds.length > 0) {
      await db.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [actorIds]);
      actorIds.length = 0;
    }
  });

  afterAll(async () => {
    await db.end();
  });

  it("accepts and starts service for the current assignee with timestamps and history", async () => {
    const admin = await createActor("ADMIN", { name: "操作管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "操作客服" });
    const technician = await createActor("TECHNICIAN", { name: "操作维修员" });
    const base = await createBase(admin.id, "FLOW");
    const order = await createManualOrder(admin, base, new Date("2026-12-28T01:00:00.000Z"));
    await dispatchTo(order.id, technician, service, new Date("2026-12-28T01:30:00.000Z"));

    const acceptedAt = new Date("2026-12-28T02:00:00.000Z");
    const accepted = await acceptWorkOrder(
      actorPayload(technician),
      order.id,
      { version: 1 },
      acceptedAt,
    );
    expect(accepted).toMatchObject({
      id: order.id,
      status: "PENDING_VISIT",
      version: 2,
      assigneeId: technician.id,
      acceptedAt: "2026-12-28T02:00:00.000Z",
      arrivedAt: null,
    });
    expect(accepted.events.at(-1)).toMatchObject({
      action: "TECHNICIAN_ACCEPT",
      fromStatus: "PENDING_ACCEPT",
      toStatus: "PENDING_VISIT",
      fromAssigneeId: null,
      toAssigneeId: null,
      actorId: technician.id,
      actorNameSnapshot: technician.name,
      reason: null,
      createdAt: "2026-12-28T02:00:00.000Z",
    });

    const startedAt = new Date("2026-12-28T02:45:00.000Z");
    const started = await startWorkOrderService(
      actorPayload(technician),
      order.id,
      { version: 2 },
      startedAt,
    );
    expect(started).toMatchObject({
      id: order.id,
      status: "IN_SERVICE",
      version: 3,
      assigneeId: technician.id,
      acceptedAt: "2026-12-28T02:00:00.000Z",
      arrivedAt: "2026-12-28T02:45:00.000Z",
    });
    expect(started.events.at(-1)).toMatchObject({
      action: "TECHNICIAN_START_SERVICE",
      fromStatus: "PENDING_VISIT",
      toStatus: "IN_SERVICE",
      fromAssigneeId: null,
      toAssigneeId: null,
      actorId: technician.id,
      actorNameSnapshot: technician.name,
      reason: null,
      createdAt: "2026-12-28T02:45:00.000Z",
    });
    expect(started.events.map((event) => event.action)).toEqual([
      "SERVICE_CREATE_MANUAL",
      "SERVICE_DISPATCH",
      "TECHNICIAN_ACCEPT",
      "TECHNICIAN_START_SERVICE",
    ]);

    const persisted = await db.query(
      `SELECT status::text AS status, version, accepted_at, arrived_at
       FROM work_orders WHERE id = $1`,
      [order.id],
    );
    expect(persisted.rows[0]).toMatchObject({
      status: "IN_SERVICE",
      version: 3,
      accepted_at: acceptedAt,
      arrived_at: startedAt,
    });
  });

  it("rejects non-assignees, administrators and former assignees", async () => {
    const admin = await createActor("ADMIN", { name: "越权管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "越权客服" });
    const technicianA = await createActor("TECHNICIAN", { name: "越权维修员甲" });
    const technicianB = await createActor("TECHNICIAN", { name: "越权维修员乙" });
    const warehouse = await createActor("WAREHOUSE", { name: "越权库管" });
    const base = await createBase(admin.id, "ACCESS");
    const order = await createManualOrder(admin, base, new Date("2026-12-28T03:00:00.000Z"));

    await expectApiError(
      acceptWorkOrder(actorPayload(technicianA), order.id, { version: 0 }),
      403,
      "WORK_ORDER_OUT_OF_SCOPE",
    );

    await dispatchTo(order.id, technicianA, service, new Date("2026-12-28T03:10:00.000Z"));

    await expectApiError(
      acceptWorkOrder(actorPayload(technicianB), order.id, { version: 1 }),
      403,
      "WORK_ORDER_OUT_OF_SCOPE",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(admin), order.id, { version: 1 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(service), order.id, { version: 1 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(warehouse), order.id, { version: 1 }),
      403,
      "FORBIDDEN",
    );

    await acceptWorkOrder(
      actorPayload(technicianA),
      order.id,
      { version: 1 },
      new Date("2026-12-28T03:20:00.000Z"),
    );
    await reassignWorkOrder(
      actorPayload(service),
      order.id,
      { version: 2, technicianId: technicianB.id, reason: "改派验证只读" },
      new Date("2026-12-28T03:30:00.000Z"),
    );

    await expectApiError(
      acceptWorkOrder(actorPayload(technicianA), order.id, { version: 3 }),
      403,
      "WORK_ORDER_READ_ONLY",
    );
    await expectApiError(
      startWorkOrderService(actorPayload(technicianA), order.id, { version: 3 }),
      403,
      "WORK_ORDER_READ_ONLY",
    );
    await expectApiError(
      startWorkOrderService(actorPayload(admin), order.id, { version: 3 }),
      403,
      "FORBIDDEN",
    );

    const detail = await getWorkOrderDetail(admin, order.id);
    expect(detail).toMatchObject({
      status: "PENDING_ACCEPT",
      version: 3,
      assigneeId: technicianB.id,
      acceptedAt: null,
      arrivedAt: null,
    });
    expect(detail.events.map((event) => event.action)).toEqual([
      "SERVICE_CREATE_MANUAL",
      "SERVICE_DISPATCH",
      "TECHNICIAN_ACCEPT",
      "SERVICE_REASSIGN",
    ]);

    const reassignedAccepted = await acceptWorkOrder(
      actorPayload(technicianB),
      order.id,
      { version: 3 },
      new Date("2026-12-28T03:40:00.000Z"),
    );
    expect(reassignedAccepted).toMatchObject({
      status: "PENDING_VISIT",
      version: 4,
      acceptedAt: "2026-12-28T03:40:00.000Z",
      arrivedAt: null,
    });
    const reassignedStarted = await startWorkOrderService(
      actorPayload(technicianB),
      order.id,
      { version: 4 },
      new Date("2026-12-28T03:50:00.000Z"),
    );
    expect(reassignedStarted).toMatchObject({
      status: "IN_SERVICE",
      version: 5,
      acceptedAt: "2026-12-28T03:40:00.000Z",
      arrivedAt: "2026-12-28T03:50:00.000Z",
    });
  });

  it("rejects invalid states, wrong versions and repeated operations", async () => {
    const admin = await createActor("ADMIN", { name: "状态管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "状态客服" });
    const technician = await createActor("TECHNICIAN", { name: "状态维修员" });
    const base = await createBase(admin.id, "STATE");
    const order = await createManualOrder(admin, base, new Date("2026-12-28T04:00:00.000Z"));

    await expectApiError(
      startWorkOrderService(actorPayload(technician), order.id, { version: 0 }),
      403,
      "WORK_ORDER_OUT_OF_SCOPE",
    );

    await dispatchTo(order.id, technician, service, new Date("2026-12-28T04:10:00.000Z"));

    await expectApiError(
      startWorkOrderService(actorPayload(technician), order.id, { version: 1 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(technician), order.id, { version: 0 }),
      409,
      "WORK_ORDER_VERSION_CONFLICT",
    );
    await acceptWorkOrder(
      actorPayload(technician),
      order.id,
      { version: 1 },
      new Date("2026-12-28T04:20:00.000Z"),
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(technician), order.id, { version: 2 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      startWorkOrderService(actorPayload(technician), order.id, { version: 1 }),
      409,
      "WORK_ORDER_VERSION_CONFLICT",
    );
    await startWorkOrderService(
      actorPayload(technician),
      order.id,
      { version: 2 },
      new Date("2026-12-28T04:30:00.000Z"),
    );
    await expectApiError(
      startWorkOrderService(actorPayload(technician), order.id, { version: 3 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(technician), order.id, { version: 3 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(technician), order.id, { version: 99 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );

    const detail = await getWorkOrderDetail(admin, order.id);
    expect(detail.events.filter((event) => event.action.startsWith("TECHNICIAN_"))).toHaveLength(2);
  });

  it("returns one 409 and a single accept history for concurrent acceptance", async () => {
    const admin = await createActor("ADMIN", { name: "并发接单管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "并发接单客服" });
    const technician = await createActor("TECHNICIAN", { name: "并发接单维修员" });
    const base = await createBase(admin.id, "RACE");
    const order = await createManualOrder(admin, base, new Date("2026-12-28T05:00:00.000Z"));
    await dispatchTo(order.id, technician, service, new Date("2026-12-28T05:10:00.000Z"));

    const results = await Promise.allSettled([
      acceptWorkOrder(actorPayload(technician), order.id, { version: 1 }, new Date("2026-12-28T05:20:00.000Z")),
      acceptWorkOrder(actorPayload(technician), order.id, { version: 1 }, new Date("2026-12-28T05:20:01.000Z")),
    ]);

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      status: 409,
      code: "INVALID_WORK_ORDER_STATE",
    });

    const detail = await getWorkOrderDetail(admin, order.id);
    expect(detail).toMatchObject({
      status: "PENDING_VISIT",
      version: 2,
      arrivedAt: null,
    });
    expect(detail.events.filter((event) => event.action === "TECHNICIAN_ACCEPT")).toHaveLength(1);
  });
});

import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole, UserStatus, WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import {
  dispatchWorkOrder,
  reassignWorkOrder,
} from "../../src/modules/work-orders/dispatch-service";
import { getWorkOrderDetail } from "../../src/modules/work-orders/detail-service";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T33${randomUUID().slice(0, 8).toUpperCase()}`;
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
    [id, `wo-dispatch-test-${randomUUID()}`, name, role, workerType, status],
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

function manualActor(actor: TestActor) {
  return { id: actor.id, name: actor.name, role: actor.role };
}

function dispatchActor(actor: TestActor) {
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
    contactPhone: "13800003300",
    storeNameInput: `${prefix}-门店快照`,
    serviceAddress: `${prefix}-地址快照`,
    faultDescription: `${prefix}-任务说明`,
    expectedVisitAt: "2026-12-27T09:30",
    priority: "NORMAL",
    serviceType: "IN_WARRANTY",
    handlingMethod: "ONSITE",
    feeAmount: null,
    ...overrides,
  };
}

async function createManualOrder(actor: TestActor, base: Parameters<typeof manualInput>[0], now = new Date()) {
  const order = await createManualWorkOrder(manualActor(actor), manualInput(base), now);
  workOrderIds.add(order.id);
  return order;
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

describe("work order dispatch and reassignment", () => {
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

  it("dispatches a ready order and records dispatch history", async () => {
    const admin = await createActor("ADMIN", { name: "分派管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "分派客服" });
    const technician = await createActor("TECHNICIAN", { name: "分派维修员" });
    const base = await createBase(admin.id, "DISPATCH");
    const order = await createManualOrder(admin, base, new Date("2026-12-27T01:00:00.000Z"));

    const dispatchedAt = new Date("2026-12-27T02:00:00.000Z");
    const detail = await dispatchWorkOrder(
      dispatchActor(service),
      order.id,
      { version: 0, technicianId: technician.id, reason: "  按区域分派  " },
      dispatchedAt,
    );

    expect(detail).toMatchObject({
      id: order.id,
      orderNo: order.orderNo,
      status: "PENDING_ACCEPT",
      version: 1,
      assigneeId: technician.id,
      assignee: {
        id: technician.id,
        name: technician.name,
        username: expect.any(String),
        role: "TECHNICIAN",
        status: "ACTIVE",
      },
      dispatchedBy: service.id,
      dispatcher: { id: service.id, name: service.name, role: "CUSTOMER_SERVICE" },
      dispatchedAt: "2026-12-27T02:00:00.000Z",
      acceptedAt: null,
      arrivedAt: null,
    });
    expect(detail.events.map((event) => ({
      action: event.action,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      fromAssigneeId: event.fromAssigneeId,
      toAssigneeId: event.toAssigneeId,
      actorId: event.actorId,
      actorNameSnapshot: event.actorNameSnapshot,
      reason: event.reason,
      createdAt: event.createdAt,
    }))).toEqual([
      {
        action: "SERVICE_CREATE_MANUAL",
        fromStatus: null,
        toStatus: "PENDING_DISPATCH",
        fromAssigneeId: null,
        toAssigneeId: null,
        actorId: admin.id,
        actorNameSnapshot: admin.name,
        reason: null,
        createdAt: "2026-12-27T01:00:00.000Z",
      },
      {
        action: "SERVICE_DISPATCH",
        fromStatus: "PENDING_DISPATCH",
        toStatus: "PENDING_ACCEPT",
        fromAssigneeId: null,
        toAssigneeId: technician.id,
        actorId: service.id,
        actorNameSnapshot: service.name,
        reason: "按区域分派",
        createdAt: "2026-12-27T02:00:00.000Z",
      },
    ]);
    expect(detail.events[1]).toMatchObject({
      fromAssignee: null,
      toAssignee: { id: technician.id, name: technician.name },
      actor: { id: service.id, name: service.name },
    });

    const technicianView = await getWorkOrderDetail(technician, order.id);
    expect(technicianView.assigneeId).toBe(technician.id);

    const secondOrder = await createManualOrder(admin, base, new Date("2026-12-27T03:00:00.000Z"));
    const adminDispatched = await dispatchWorkOrder(
      dispatchActor(admin),
      secondOrder.id,
      { version: 0, technicianId: technician.id },
      new Date("2026-12-27T04:00:00.000Z"),
    );
    expect(adminDispatched).toMatchObject({
      status: "PENDING_ACCEPT",
      version: 1,
      assigneeId: technician.id,
      dispatchedBy: admin.id,
      dispatchedAt: "2026-12-27T04:00:00.000Z",
    });
    expect(adminDispatched.events[1]).toMatchObject({
      action: "SERVICE_DISPATCH",
      reason: null,
      actorId: admin.id,
    });
  });

  it("reassigns from pending accept and pending visit, resets acceptance and preserves assignee history", async () => {
    const admin = await createActor("ADMIN", { name: "改派管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "改派客服" });
    const technicianA = await createActor("TECHNICIAN", { name: "改派维修员甲" });
    const technicianB = await createActor("TECHNICIAN", { name: "改派维修员乙", workerType: "OUTSOURCED" });
    const technicianC = await createActor("TECHNICIAN", { name: "改派维修员丙" });
    const base = await createBase(admin.id, "REASSIGN");
    const order = await createManualOrder(admin, base, new Date("2026-12-27T05:00:00.000Z"));

    await dispatchWorkOrder(
      dispatchActor(service),
      order.id,
      { version: 0, technicianId: technicianA.id },
      new Date("2026-12-27T05:30:00.000Z"),
    );

    const reassigned = await reassignWorkOrder(
      dispatchActor(admin),
      order.id,
      { version: 1, technicianId: technicianB.id, reason: "  原负责人临时请假 " },
      new Date("2026-12-27T06:00:00.000Z"),
    );
    expect(reassigned).toMatchObject({
      status: "PENDING_ACCEPT",
      version: 2,
      assigneeId: technicianB.id,
      assignee: { id: technicianB.id, workerType: "OUTSOURCED" },
      dispatchedBy: admin.id,
      dispatcher: { id: admin.id, role: "ADMIN" },
      dispatchedAt: "2026-12-27T06:00:00.000Z",
      acceptedAt: null,
      arrivedAt: null,
    });
    expect(reassigned.events.map((event) => event.action)).toEqual([
      "SERVICE_CREATE_MANUAL",
      "SERVICE_DISPATCH",
      "SERVICE_REASSIGN",
    ]);
    expect(reassigned.events[2]).toMatchObject({
      fromStatus: "PENDING_ACCEPT",
      toStatus: "PENDING_ACCEPT",
      fromAssigneeId: technicianA.id,
      fromAssignee: { id: technicianA.id, name: technicianA.name },
      toAssigneeId: technicianB.id,
      toAssignee: { id: technicianB.id, name: technicianB.name },
      actorId: admin.id,
      actorNameSnapshot: admin.name,
      reason: "原负责人临时请假",
      createdAt: "2026-12-27T06:00:00.000Z",
    });

    const formerAssigneeView = await getWorkOrderDetail(technicianA, order.id);
    expect(formerAssigneeView.assigneeId).toBe(technicianB.id);
    expect(formerAssigneeView.events.map((event) => event.action)).toEqual([
      "SERVICE_CREATE_MANUAL",
      "SERVICE_DISPATCH",
      "SERVICE_REASSIGN",
    ]);
    const newAssigneeView = await getWorkOrderDetail(technicianB, order.id);
    expect(newAssigneeView.assigneeId).toBe(technicianB.id);

    const visitAcceptedAt = new Date("2026-12-27T06:30:00.000Z");
    await db.query(
      `UPDATE work_orders
       SET status = 'PENDING_VISIT'::"WorkOrderStatus",
           accepted_at = $2,
           arrived_at = NULL,
           version = version + 1,
           updated_at = $2
       WHERE id = $1`,
      [order.id, visitAcceptedAt],
    );
    await db.query(
      `INSERT INTO work_order_events
         (id, work_order_id, action, from_status, to_status, from_assignee_id, to_assignee_id,
          actor_id, actor_name_snapshot, reason, created_at)
       VALUES ($1, $2, 'TEST_ACCEPT', 'PENDING_ACCEPT', 'PENDING_VISIT', $3, $3, $3, $4, NULL, $5)`,
      [randomUUID(), order.id, technicianB.id, technicianB.name, visitAcceptedAt],
    );

    const reassignedFromVisit = await reassignWorkOrder(
      dispatchActor(service),
      order.id,
      { version: 3, technicianId: technicianC.id, reason: "待上门阶段调整" },
      new Date("2026-12-27T07:00:00.000Z"),
    );
    expect(reassignedFromVisit).toMatchObject({
      status: "PENDING_ACCEPT",
      version: 4,
      assigneeId: technicianC.id,
      dispatchedBy: service.id,
      dispatcher: { id: service.id, role: "CUSTOMER_SERVICE" },
      dispatchedAt: "2026-12-27T07:00:00.000Z",
      acceptedAt: null,
      arrivedAt: null,
    });
    expect(reassignedFromVisit.events.at(-1)).toMatchObject({
      action: "SERVICE_REASSIGN",
      fromStatus: "PENDING_VISIT",
      toStatus: "PENDING_ACCEPT",
      fromAssigneeId: technicianB.id,
      toAssigneeId: technicianC.id,
      actorId: service.id,
      reason: "待上门阶段调整",
    });
    expect(reassignedFromVisit.events.map((event) => event.action)).toEqual([
      "SERVICE_CREATE_MANUAL",
      "SERVICE_DISPATCH",
      "SERVICE_REASSIGN",
      "TEST_ACCEPT",
      "SERVICE_REASSIGN",
    ]);

    const previousAssigneeView = await getWorkOrderDetail(technicianB, order.id);
    expect(previousAssigneeView.assigneeId).toBe(technicianC.id);
    const currentAssigneeView = await getWorkOrderDetail(technicianC, order.id);
    expect(currentAssigneeView.assigneeId).toBe(technicianC.id);
  });

  it("rejects unauthorized roles, invalid statuses, unchanged assignees and invalid targets", async () => {
    const admin = await createActor("ADMIN", { name: "约束管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "约束客服" });
    const technicianA = await createActor("TECHNICIAN", { name: "约束维修员甲" });
    const technicianDisabled = await createActor("TECHNICIAN", {
      name: "约束停用维修员",
      status: "DISABLED",
    });
    const warehouse = await createActor("WAREHOUSE", { name: "约束库管" });
    const base = await createBase(admin.id, "INVALID");
    const order = await createManualOrder(admin, base, new Date("2026-12-27T08:00:00.000Z"));

    await expectApiError(
      dispatchWorkOrder(dispatchActor(technicianA), order.id, { version: 0, technicianId: technicianA.id }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      dispatchWorkOrder(dispatchActor(warehouse), order.id, { version: 0, technicianId: technicianA.id }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      dispatchWorkOrder(dispatchActor(service), order.id, { version: 0, technicianId: technicianDisabled.id }),
      409,
      "TECHNICIAN_NOT_ACTIVE",
    );
    await expectApiError(
      dispatchWorkOrder(dispatchActor(service), order.id, { version: 0, technicianId: admin.id }),
      404,
      "TECHNICIAN_NOT_FOUND",
    );
    await expectApiError(
      dispatchWorkOrder(dispatchActor(service), order.id, { version: 0, technicianId: randomUUID() }),
      404,
      "TECHNICIAN_NOT_FOUND",
    );

    for (const status of ["PENDING_CONFIRM", "PENDING_ACCEPT", "CANCELLED"]) {
      await db.query('UPDATE work_orders SET status = $2::"WorkOrderStatus" WHERE id = $1', [order.id, status]);
      await expectApiError(
        dispatchWorkOrder(dispatchActor(service), order.id, { version: 0, technicianId: technicianA.id }),
        409,
        "INVALID_WORK_ORDER_STATE",
      );
    }
    await db.query('UPDATE work_orders SET status = \'PENDING_DISPATCH\'::"WorkOrderStatus" WHERE id = $1', [order.id]);

    await dispatchWorkOrder(
      dispatchActor(service),
      order.id,
      { version: 0, technicianId: technicianA.id },
      new Date("2026-12-27T09:00:00.000Z"),
    );
    await expectApiError(
      dispatchWorkOrder(dispatchActor(service), order.id, { version: 1, technicianId: technicianA.id }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      reassignWorkOrder(dispatchActor(admin), order.id, { version: 1, technicianId: technicianA.id }),
      409,
      "WORK_ORDER_ASSIGNEE_UNCHANGED",
    );
    await expectApiError(
      reassignWorkOrder(dispatchActor(admin), order.id, { version: 1, technicianId: technicianDisabled.id }),
      409,
      "TECHNICIAN_NOT_ACTIVE",
    );
    await expectApiError(
      reassignWorkOrder(dispatchActor(admin), order.id, { version: 0, technicianId: technicianDisabled.id }),
      409,
      "WORK_ORDER_VERSION_CONFLICT",
    );
    await expectApiError(
      reassignWorkOrder(dispatchActor(technicianA), order.id, { version: 1, technicianId: technicianDisabled.id }),
      403,
      "FORBIDDEN",
    );

    for (const status of ["PENDING_CONFIRM", "PENDING_DISPATCH", "IN_SERVICE", "PENDING_REVIEW", "COMPLETED", "CANCELLED"]) {
      await db.query('UPDATE work_orders SET status = $2::"WorkOrderStatus" WHERE id = $1', [order.id, status]);
      await expectApiError(
        reassignWorkOrder(dispatchActor(admin), order.id, { version: 1, technicianId: technicianDisabled.id }),
        409,
        "INVALID_WORK_ORDER_STATE",
      );
    }
  });

  it("revalidates archive and readiness before dispatch", async () => {
    const admin = await createActor("ADMIN", { name: "校验管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "校验客服" });
    const technician = await createActor("TECHNICIAN", { name: "校验维修员" });
    const base = await createBase(admin.id, "READY");
    const order = await createManualOrder(admin, base, new Date("2026-12-27T10:00:00.000Z"));

    await db.query('UPDATE devices SET status = \'RETIRED\'::"DeviceStatus" WHERE id = $1', [base.device.id]);
    await expectApiError(
      dispatchWorkOrder(dispatchActor(service), order.id, { version: 0, technicianId: technician.id }),
      409,
      "WORK_ORDER_INCOMPLETE",
      "关联设备处于启用状态",
    );

    await db.query('UPDATE devices SET status = \'ACTIVE\'::"DeviceStatus" WHERE id = $1', [base.device.id]);
    await db.query("UPDATE work_orders SET product_series = NULL WHERE id = $1", [order.id]);
    await expectApiError(
      dispatchWorkOrder(dispatchActor(service), order.id, { version: 0, technicianId: technician.id }),
      409,
      "WORK_ORDER_INCOMPLETE",
      "产品系列",
    );
    const unchanged = await getWorkOrderDetail(admin, order.id);
    expect(unchanged).toMatchObject({
      status: "PENDING_DISPATCH",
      version: 0,
      assigneeId: null,
    });
    expect(unchanged.events.map((event) => event.action)).toEqual(["SERVICE_CREATE_MANUAL"]);
  });

  it("returns one 409 and a single reassignment history for concurrent reassignment", async () => {
    const admin = await createActor("ADMIN", { name: "并发管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "并发客服" });
    const technicianA = await createActor("TECHNICIAN", { name: "并发维修员甲" });
    const technicianB = await createActor("TECHNICIAN", { name: "并发维修员乙" });
    const technicianC = await createActor("TECHNICIAN", { name: "并发维修员丙" });
    const base = await createBase(admin.id, "RACE");
    const order = await createManualOrder(admin, base, new Date("2026-12-27T11:00:00.000Z"));

    await dispatchWorkOrder(
      dispatchActor(service),
      order.id,
      { version: 0, technicianId: technicianA.id },
      new Date("2026-12-27T11:10:00.000Z"),
    );

    const results = await Promise.allSettled([
      reassignWorkOrder(
        dispatchActor(admin),
        order.id,
        { version: 1, technicianId: technicianB.id, reason: "并发改派甲" },
        new Date("2026-12-27T11:20:00.000Z"),
      ),
      reassignWorkOrder(
        dispatchActor(service),
        order.id,
        { version: 1, technicianId: technicianC.id, reason: "并发改派乙" },
        new Date("2026-12-27T11:20:01.000Z"),
      ),
    ]);

    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const rejection = rejected[0] as PromiseRejectedResult;
    expect(rejection.reason).toBeInstanceOf(ApiError);
    expect(rejection.reason).toMatchObject({
      status: 409,
      code: "WORK_ORDER_VERSION_CONFLICT",
    });

    const detail = await getWorkOrderDetail(admin, order.id);
    expect(detail).toMatchObject({
      status: "PENDING_ACCEPT",
      version: 2,
      acceptedAt: null,
      arrivedAt: null,
    });
    expect([technicianB.id, technicianC.id]).toContain(detail.assigneeId);
    expect(detail.events.map((event) => event.action)).toEqual([
      "SERVICE_CREATE_MANUAL",
      "SERVICE_DISPATCH",
      "SERVICE_REASSIGN",
    ]);
    expect(detail.events.filter((event) => event.action === "SERVICE_REASSIGN")).toHaveLength(1);
  });
});

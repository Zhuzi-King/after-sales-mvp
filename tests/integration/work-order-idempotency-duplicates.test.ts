import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";
import { listPendingRepairOrders } from "../../src/modules/work-orders/pending-review-service";
import { createPublicRepairOrder } from "../../src/modules/work-orders/public-report-service";
import { createTechnicianWorkOrder } from "../../src/modules/work-orders/technician-create-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T211${randomUUID().slice(0, 8).toUpperCase()}`;
const workOrderIds = new Set<string>();
const actorIds: string[] = [];

async function createActor(role: UserRole, name: string) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, created_at, updated_at)
     VALUES ($1, $2, 'test-hash', $3, $4::"UserRole", $5, 'ACTIVE', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [id, `t211-test-${randomUUID()}`, name, role, role === "TECHNICIAN" ? "INTERNAL" : null],
  );
  actorIds.push(id);
  return { id, name, role };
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
    contactName: `${prefix}-门店联系人`,
    contactPhone: "13900021100",
  });
  const device = await createDevice(actorId, {
    storeId: store.id,
    deviceCode: `${prefix}-DEV-${suffix}`,
    serialNo: `${prefix}-${suffix}-SN`,
    productSeries: `系列-${suffix}`,
    model: `型号-${suffix}`,
  });
  return { customer, store, device };
}

function manualInput(ids: { customerId: string; storeId: string; deviceId: string }, overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    orderType: "REPAIR",
    ...ids,
    contactName: "手工联系人",
    contactPhone: "13800021100",
    storeNameInput: `${prefix}-手工门店`,
    serviceAddress: `${prefix}-手工地址`,
    faultDescription: "手工建单故障描述",
    priority: "NORMAL",
    serviceType: "IN_WARRANTY",
    handlingMethod: "ONSITE",
    feeAmount: null,
    ...overrides,
  };
}

function technicianInput(serialNo: string, overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    orderType: "REPAIR",
    serialNo,
    contactName: "维修联系人",
    contactPhone: "13700021100",
    storeNameInput: `${prefix}-维修门店`,
    serviceAddress: `${prefix}-维修地址`,
    faultDescription: "维修自助故障描述",
    priority: "NORMAL",
    serviceType: "IN_WARRANTY",
    handlingMethod: "ONSITE",
    feeAmount: null,
    ...overrides,
  };
}

function publicInput(serialNo: string, idempotencyKey = randomUUID()) {
  return {
    idempotencyKey,
    contactName: "匿名联系人",
    contactPhone: "13600021100",
    storeName: `${prefix}-匿名门店`,
    serviceAddress: `${prefix}-匿名地址`,
    serialNo,
    productSeries: "匿名系列",
    faultDescription: "匿名故障描述",
    expectedVisitAt: null,
    uploadTokens: [],
  };
}

async function expectApiError(promise: Promise<unknown>, status: number, code: string) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, code });
    return;
  }
  throw new Error(`Expected ApiError ${status} ${code}`);
}

async function countByKey(idempotencyKey: string) {
  const result = await db.query<{ orders: number; events: number }>(
    `SELECT
       (SELECT count(*) FROM work_orders WHERE idempotency_key = $1)::int AS orders,
       (SELECT count(*) FROM work_order_events e JOIN work_orders w ON w.id = e.work_order_id WHERE w.idempotency_key = $1)::int AS events`,
    [idempotencyKey],
  );
  return result.rows[0];
}

describe("three-entry work order idempotency and duplicate hints", () => {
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

  it("returns the first SERVICE_MANUAL order for sequential and concurrent duplicate keys", async () => {
    const service = await createActor("CUSTOMER_SERVICE", "幂等客服");
    const base = await createBase(service.id, "MANUAL");
    const ids = { customerId: base.customer.id, storeId: base.store.id, deviceId: base.device.id };
    const idempotencyKey = randomUUID().toUpperCase();
    const input = manualInput(ids, { idempotencyKey });

    const first = await createManualWorkOrder(service, input, new Date("2026-12-24T06:00:00.000Z"));
    workOrderIds.add(first.id);
    const second = await createManualWorkOrder(service, input, new Date("2026-12-24T06:01:00.000Z"));
    workOrderIds.add(second.id);
    expect(second.id).toBe(first.id);
    expect(second.orderNo).toBe(first.orderNo);

    const concurrentKey = randomUUID();
    const concurrentInput = manualInput(ids, { idempotencyKey: concurrentKey });
    const concurrent = await Promise.all([
      createManualWorkOrder(service, concurrentInput, new Date("2026-12-24T06:02:00.000Z")),
      createManualWorkOrder(service, concurrentInput, new Date("2026-12-24T06:02:01.000Z")),
    ]);
    concurrent.forEach((order) => workOrderIds.add(order.id));
    expect(concurrent[0].id).toBe(concurrent[1].id);
    expect(concurrent[0].orderNo).toBe(concurrent[1].orderNo);
    expect(await countByKey(concurrentKey)).toEqual({ orders: 1, events: 1 });

    const separate = await createManualWorkOrder(
      service,
      manualInput(ids, { idempotencyKey: randomUUID() }),
      new Date("2026-12-24T06:03:00.000Z"),
    );
    workOrderIds.add(separate.id);
    expect(separate.id).not.toBe(first.id);
    expect(separate.orderNo).not.toBe(first.orderNo);
  });

  it("returns the first TECHNICIAN_MANUAL order for sequential and concurrent duplicate keys", async () => {
    const admin = await createActor("ADMIN", "档案管理员");
    const technician = await createActor("TECHNICIAN", "幂等维修员");
    const base = await createBase(admin.id, "TECH");
    const idempotencyKey = randomUUID();
    const input = technicianInput(base.device.serialNo, { idempotencyKey });

    const first = await createTechnicianWorkOrder(technician, input, new Date("2026-12-24T07:00:00.000Z"));
    workOrderIds.add(first.id);
    const second = await createTechnicianWorkOrder(technician, input, new Date("2026-12-24T07:01:00.000Z"));
    workOrderIds.add(second.id);
    expect(second.id).toBe(first.id);
    expect(second.orderNo).toBe(first.orderNo);
    expect(second.assigneeId).toBe(technician.id);

    const concurrentKey = randomUUID();
    const concurrentInput = technicianInput(base.device.serialNo, { idempotencyKey: concurrentKey });
    const concurrent = await Promise.all([
      createTechnicianWorkOrder(technician, concurrentInput, new Date("2026-12-24T07:02:00.000Z")),
      createTechnicianWorkOrder(technician, concurrentInput, new Date("2026-12-24T07:02:01.000Z")),
    ]);
    concurrent.forEach((order) => workOrderIds.add(order.id));
    expect(concurrent[0].id).toBe(concurrent[1].id);
    expect(concurrent[0].orderNo).toBe(concurrent[1].orderNo);
    expect(await countByKey(concurrentKey)).toEqual({ orders: 1, events: 1 });

    const separate = await createTechnicianWorkOrder(
      technician,
      technicianInput(base.device.serialNo, { idempotencyKey: randomUUID() }),
      new Date("2026-12-24T07:03:00.000Z"),
    );
    workOrderIds.add(separate.id);
    expect(separate.id).not.toBe(first.id);
  });

  it("keeps idempotency keys global and rejects reuse across entry points or creators", async () => {
    const service = await createActor("CUSTOMER_SERVICE", "跨入口客服");
    const otherService = await createActor("CUSTOMER_SERVICE", "其他客服");
    const technician = await createActor("TECHNICIAN", "跨入口维修员");
    const base = await createBase(service.id, "CROSS");
    const ids = { customerId: base.customer.id, storeId: base.store.id, deviceId: base.device.id };
    const sharedKey = randomUUID();
    const first = await createManualWorkOrder(service, manualInput(ids, { idempotencyKey: sharedKey }));
    workOrderIds.add(first.id);

    await expectApiError(
      createTechnicianWorkOrder(technician, technicianInput(base.device.serialNo, { idempotencyKey: sharedKey })),
      409,
      "IDEMPOTENCY_KEY_CONFLICT",
    );
    await expectApiError(
      createPublicRepairOrder(publicInput(base.device.serialNo, sharedKey)),
      409,
      "IDEMPOTENCY_KEY_CONFLICT",
    );
    await expectApiError(
      createManualWorkOrder(otherService, manualInput(ids, { idempotencyKey: sharedKey })),
      409,
      "IDEMPOTENCY_KEY_CONFLICT",
    );
    expect(await countByKey(sharedKey)).toEqual({ orders: 1, events: 1 });

    const publicKey = randomUUID();
    const publicOrder = await createPublicRepairOrder(publicInput(base.device.serialNo, publicKey));
    workOrderIds.add(publicOrder.workOrderId);
    await expectApiError(
      createManualWorkOrder(service, manualInput(ids, { idempotencyKey: publicKey })),
      409,
      "IDEMPOTENCY_KEY_CONFLICT",
    );
    expect(await countByKey(publicKey)).toEqual({ orders: 1, events: 1 });
  });

  it("shows traceable duplicate hints across all three sources without merging or blocking creation", async () => {
    const service = await createActor("CUSTOMER_SERVICE", "重复提示客服");
    const technician = await createActor("TECHNICIAN", "重复提示维修员");
    const base = await createBase(service.id, "DUP");
    const ids = { customerId: base.customer.id, storeId: base.store.id, deviceId: base.device.id };

    const qr = await createPublicRepairOrder(publicInput(base.device.serialNo));
    workOrderIds.add(qr.workOrderId);
    expect(Object.keys(qr).sort()).toEqual(["created", "orderNo", "workOrderId"]);

    const manual = await createManualWorkOrder(service, manualInput(ids));
    workOrderIds.add(manual.id);
    expect(manual.duplicateHint).toMatchObject({
      suspected: true,
      sameSerialNo: true,
      sameDevice: true,
    });
    expect(manual.duplicateHint.relatedOrders).toEqual([
      expect.objectContaining({
        workOrderId: qr.workOrderId,
        orderNo: qr.orderNo,
        status: "PENDING_CONFIRM",
        source: "CUSTOMER_QR",
        matchReasons: ["SAME_SERIAL_NO", "SAME_DEVICE"],
      }),
    ]);
    expect(Object.keys(manual.duplicateHint.relatedOrders[0]).sort()).toEqual([
      "createdAt",
      "matchReasons",
      "orderNo",
      "source",
      "status",
      "workOrderId",
    ]);

    const tech = await createTechnicianWorkOrder(technician, technicianInput(base.device.serialNo));
    workOrderIds.add(tech.id);
    expect(tech.duplicateHint.suspected).toBe(true);
    expect(tech.duplicateHint.relatedOrders.map((order) => order.orderNo).sort()).toEqual(
      [qr.orderNo, manual.orderNo].sort(),
    );
    expect(tech.duplicateHint.relatedOrders.every((order) => order.workOrderId !== tech.id)).toBe(true);

    const orderCounts = await db.query<{ total: number; qr_status: string; manual_status: string; tech_status: string }>(
      `SELECT
         (SELECT count(*) FROM work_orders WHERE device_id = $1 AND status NOT IN ('COMPLETED','CANCELLED'))::int AS total,
         (SELECT status::text FROM work_orders WHERE id = $2) AS qr_status,
         (SELECT status::text FROM work_orders WHERE id = $3) AS manual_status,
         (SELECT status::text FROM work_orders WHERE id = $4) AS tech_status`,
      [base.device.id, qr.workOrderId, manual.id, tech.id],
    );
    expect(orderCounts.rows[0]).toEqual({
      total: 3,
      qr_status: "PENDING_CONFIRM",
      manual_status: "PENDING_DISPATCH",
      tech_status: "PENDING_ACCEPT",
    });

    const pendingList = await listPendingRepairOrders({ serialNo: base.device.serialNo, pageSize: 100 });
    const qrFromList = pendingList.workOrders.find((order) => order.id === qr.workOrderId);
    expect(qrFromList?.duplicateHint.relatedOrders.map((order) => order.orderNo).sort()).toEqual(
      [manual.orderNo, tech.orderNo].sort(),
    );

    const unrelatedBase = await createBase(service.id, "UNRELATED");
    const unrelated = await createManualWorkOrder(service, manualInput({
      customerId: unrelatedBase.customer.id,
      storeId: unrelatedBase.store.id,
      deviceId: unrelatedBase.device.id,
    }));
    workOrderIds.add(unrelated.id);
    expect(unrelated.duplicateHint).toEqual({
      suspected: false,
      sameSerialNo: false,
      sameDevice: false,
      relatedOrders: [],
    });
    expect(JSON.stringify(unrelated)).not.toContain(qr.orderNo);
    expect(JSON.stringify(manual)).not.toContain("匿名故障描述");
  });
});

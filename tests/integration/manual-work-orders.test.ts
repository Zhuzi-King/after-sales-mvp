import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import { createCustomer, createStore, updateCustomer, updateStore } from "../../src/modules/customers/service";
import { createDevice, updateDevice } from "../../src/modules/devices/service";
import {
  MANUAL_WORK_ORDER_EVENT_ACTION,
  createManualWorkOrder,
  type ManualWorkOrderActor,
} from "../../src/modules/work-orders/manual-create-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T28${randomUUID().slice(0, 8).toUpperCase()}`;
const workOrderIds = new Set<string>();
const actorIds: string[] = [];

async function createActor(role: UserRole = "CUSTOMER_SERVICE", name = "手工建单客服"): Promise<ManualWorkOrderActor> {
  const id = randomUUID();
  await db.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, created_at, updated_at)
     VALUES ($1, $2, 'test-hash', $3, $4::"UserRole", $5, 'ACTIVE', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [id, `manual-test-${randomUUID()}`, name, role, role === "TECHNICIAN" ? "INTERNAL" : null],
  );
  actorIds.push(id);
  return { id, name, role };
}

async function createBase(actorId: string, suffix: string) {
  const customer = await createCustomer(actorId, {
    customerCode: `${prefix}-CUST-${suffix}`,
    name: `${prefix}-档案客户-${suffix}`,
  });
  const store = await createStore(actorId, {
    customerId: customer.id,
    storeCode: `${prefix}-STORE-${suffix}`,
    name: `${prefix}-档案门店-${suffix}`,
    address: `${prefix}-档案地址-${suffix}`,
  });
  const device = await createDevice(actorId, {
    storeId: store.id,
    deviceCode: `${prefix}-DEV-${suffix}`,
    serialNo: `${prefix}-${suffix}-SN`,
    brand: "测试品牌",
    productSeries: `档案系列-${suffix}`,
    model: `档案型号-${suffix}`,
  });
  return { customer, store, device };
}

function makeInput(
  ids: { customerId: string; storeId: string; deviceId: string },
  overrides: Record<string, unknown> = {},
) {
  return {
    idempotencyKey: randomUUID(),
    orderType: "REPAIR",
    ...ids,
    contactName: "手工建单联系人",
    contactPhone: "13800000100",
    storeNameInput: `${prefix}-手工门店快照`,
    serviceAddress: `${prefix}-手工服务地址`,
    faultDescription: "设备无法启动，需要现场维修",
    expectedVisitAt: "2026-12-24T09:30",
    priority: "HIGH",
    serviceType: "IN_WARRANTY",
    handlingMethod: "ONSITE",
    feeAmount: "120.5",
    ...overrides,
  };
}

function idsOf(base: { customer: { id: string }; store: { id: string }; device: { id: string } }) {
  return { customerId: base.customer.id, storeId: base.store.id, deviceId: base.device.id };
}

async function getOrderRow(workOrderId: string) {
  const result = await db.query(
    `SELECT order_no, order_type, source, creator_type, created_by, creator_name_snapshot,
            customer_id, store_id, device_id, store_name_input, serial_no_snapshot,
            product_series, product_model, status, contact_name, contact_phone, service_address,
            fault_description, priority, expected_visit_at, service_type, handling_method,
            fee_amount::text AS fee_amount, version
     FROM work_orders WHERE id = $1`,
    [workOrderId],
  );
  return result.rows[0] as {
    order_no: string;
    order_type: string;
    source: string;
    creator_type: string;
    created_by: string | null;
    creator_name_snapshot: string;
    customer_id: string | null;
    store_id: string | null;
    device_id: string | null;
    store_name_input: string;
    serial_no_snapshot: string;
    product_series: string | null;
    product_model: string | null;
    status: string;
    contact_name: string;
    contact_phone: string;
    service_address: string;
    fault_description: string;
    priority: string;
    expected_visit_at: Date | null;
    service_type: string | null;
    handling_method: string | null;
    fee_amount: string | null;
    version: number;
  };
}

async function getEvents(workOrderId: string) {
  const result = await db.query(
    `SELECT action, from_status, to_status, actor_id, actor_name_snapshot, reason, created_at
     FROM work_order_events WHERE work_order_id = $1 ORDER BY created_at ASC, action ASC`,
    [workOrderId],
  );
  return result.rows as Array<{
    action: string;
    from_status: string | null;
    to_status: string | null;
    actor_id: string | null;
    actor_name_snapshot: string;
    reason: string | null;
    created_at: Date;
  }>;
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

describe("manual work order creation by customer service or administrator", () => {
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

  it("creates REPAIR orders directly in PENDING_DISPATCH with archive snapshots and creation event", async () => {
    const actor = await createActor("CUSTOMER_SERVICE", "手工建单客服");
    const base = await createBase(actor.id, "REPAIR");
    const now = new Date("2026-12-24T06:00:00.000Z");

    const created = await createManualWorkOrder(actor, makeInput(idsOf(base), {
      contactName: "现场张工",
      contactPhone: "13900002222",
      storeNameInput: `${prefix}-手工门店快照`,
      serviceAddress: `${prefix}-手工服务地址 88 号`,
      faultDescription: "收银机无法启动，电源灯不亮",
      feeAmount: "120.5",
    }), now);
    workOrderIds.add(created.id);

    expect(created.orderNo).toMatch(/^WO-20261224-[A-Z0-9]{6}$/);
    expect(created).toMatchObject({
      orderType: "REPAIR",
      source: "SERVICE_MANUAL",
      status: "PENDING_DISPATCH",
      version: 0,
      priority: "HIGH",
      creatorType: "USER",
      creatorNameSnapshot: "手工建单客服",
      customerId: base.customer.id,
      storeId: base.store.id,
      deviceId: base.device.id,
      storeNameInput: `${prefix}-手工门店快照`,
      serviceAddress: `${prefix}-手工服务地址 88 号`,
      serialNoSnapshot: `${prefix}-REPAIR-SN`,
      productSeries: "档案系列-REPAIR",
      productModel: "档案型号-REPAIR",
      contactName: "现场张工",
      contactPhone: "13900002222",
      faultDescription: "收银机无法启动，电源灯不亮",
      expectedVisitAt: "2026-12-24T01:30:00.000Z",
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
      feeAmount: "120.50",
      createdAt: now.toISOString(),
    });

    const row = await getOrderRow(created.id);
    expect(row).toMatchObject({
      order_no: created.orderNo,
      order_type: "REPAIR",
      source: "SERVICE_MANUAL",
      creator_type: "USER",
      created_by: actor.id,
      creator_name_snapshot: "手工建单客服",
      customer_id: base.customer.id,
      store_id: base.store.id,
      device_id: base.device.id,
      store_name_input: `${prefix}-手工门店快照`,
      serial_no_snapshot: `${prefix}-REPAIR-SN`,
      product_series: "档案系列-REPAIR",
      product_model: "档案型号-REPAIR",
      status: "PENDING_DISPATCH",
      priority: "HIGH",
      service_type: "IN_WARRANTY",
      handling_method: "ONSITE",
      fee_amount: "120.50",
      version: 0,
    });
    expect(row.expected_visit_at?.toISOString()).toBe("2026-12-24T01:30:00.000Z");

    const events = await getEvents(created.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: MANUAL_WORK_ORDER_EVENT_ACTION,
      from_status: null,
      to_status: "PENDING_DISPATCH",
      actor_id: actor.id,
      actor_name_snapshot: "手工建单客服",
      reason: null,
    });
    expect(events[0].created_at.toISOString()).toBe(now.toISOString());

    await updateDevice(actor.id, base.device.id, { productSeries: "修改后的档案系列", model: "修改后的档案型号" });
    await updateStore(actor.id, base.store.id, { name: `${prefix}-修改后门店`, address: `${prefix}-修改后地址` });
    const snapshotRow = await getOrderRow(created.id);
    expect(snapshotRow).toMatchObject({
      serial_no_snapshot: `${prefix}-REPAIR-SN`,
      product_series: "档案系列-REPAIR",
      product_model: "档案型号-REPAIR",
      store_name_input: `${prefix}-手工门店快照`,
      service_address: `${prefix}-手工服务地址 88 号`,
    });

    const second = await createManualWorkOrder(
      actor,
      makeInput(idsOf(base), { feeAmount: null, serviceType: "OUT_OF_WARRANTY", handlingMethod: "REMOTE" }),
      new Date("2026-12-24T06:05:00.000Z"),
    );
    workOrderIds.add(second.id);
    expect(second.orderNo).not.toBe(created.orderNo);
    expect(second).toMatchObject({
      status: "PENDING_DISPATCH",
      serviceType: "OUT_OF_WARRANTY",
      handlingMethod: "REMOTE",
      feeAmount: null,
    });
  });

  it("applies type-specific service type, handling method, fee and task description rules", async () => {
    const actor = await createActor("ADMIN", "手工建单管理员");
    const base = await createBase(actor.id, "TYPES");
    const ids = idsOf(base);

    const inspection = await createManualWorkOrder(actor, makeInput(ids, {
      orderType: "INSPECTION",
      faultDescription: "巡检说明：例行检查设备运行状态",
      serviceType: null,
      handlingMethod: null,
      feeAmount: null,
      priority: undefined,
      expectedVisitAt: null,
    }));
    workOrderIds.add(inspection.id);
    expect(inspection).toMatchObject({
      orderType: "INSPECTION",
      status: "PENDING_DISPATCH",
      source: "SERVICE_MANUAL",
      faultDescription: "巡检说明：例行检查设备运行状态",
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: null,
      priority: "NORMAL",
      expectedVisitAt: null,
    });

    const inspectionRemote = await createManualWorkOrder(actor, makeInput(ids, {
      orderType: "INSPECTION",
      serviceType: null,
      handlingMethod: "REMOTE",
      feeAmount: undefined,
      faultDescription: "巡检说明：远程巡检",
    }));
    workOrderIds.add(inspectionRemote.id);
    expect(inspectionRemote).toMatchObject({ handlingMethod: "REMOTE", feeAmount: null, serviceType: null });

    const installation = await createManualWorkOrder(actor, makeInput(ids, {
      orderType: "INSTALLATION",
      faultDescription: "安装说明：新收银机安装调试",
      serviceType: null,
      handlingMethod: "",
      feeAmount: "0",
    }));
    workOrderIds.add(installation.id);
    expect(installation).toMatchObject({
      orderType: "INSTALLATION",
      status: "PENDING_DISPATCH",
      faultDescription: "安装说明：新收银机安装调试",
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: "0.00",
    });

    await expect(createManualWorkOrder(actor, makeInput(ids, {
      orderType: "INSPECTION",
      serviceType: "IN_WARRANTY",
    }))).rejects.toThrow("巡检和安装工单不适用服务类型");
    await expect(createManualWorkOrder(actor, makeInput(ids, {
      orderType: "INSPECTION",
      serviceType: null,
      feeAmount: "0",
    }))).rejects.toThrow("巡检工单不适用费用");
    await expect(createManualWorkOrder(actor, makeInput(ids, {
      orderType: "INSTALLATION",
      serviceType: "OUT_OF_WARRANTY",
    }))).rejects.toThrow("巡检和安装工单不适用服务类型");
    await expect(createManualWorkOrder(actor, makeInput(ids, { serviceType: null })))
      .rejects.toThrow("维修工单必须选择服务类型");
    await expect(createManualWorkOrder(actor, makeInput(ids, { handlingMethod: null })))
      .rejects.toThrow("维修工单必须选择处理方式");
    await expect(createManualWorkOrder(actor, makeInput(ids, { feeAmount: "-1" }))).rejects.toThrow();

    const count = await db.query("SELECT count(*)::int AS count FROM work_orders WHERE customer_id = $1", [base.customer.id]);
    expect(count.rows[0].count).toBe(3);
  });

  it("rejects warehouse/technician callers and invalid or inactive archive selections", async () => {
    const serviceActor = await createActor("CUSTOMER_SERVICE", "档案客服");
    const warehouseActor = await createActor("WAREHOUSE", "库管");
    const technicianActor = await createActor("TECHNICIAN", "维修员");
    const baseA = await createBase(serviceActor.id, "ARCHA");
    const baseB = await createBase(serviceActor.id, "ARCHB");
    const idsA = idsOf(baseA);
    const idsB = idsOf(baseB);

    await expectApiError(
      createManualWorkOrder(warehouseActor, makeInput(idsA)),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      createManualWorkOrder(technicianActor, makeInput(idsA)),
      403,
      "FORBIDDEN",
      "仅客服或管理员",
    );

    await expectApiError(
      createManualWorkOrder(serviceActor, makeInput({ ...idsA, storeId: idsB.storeId })),
      409,
      "ARCHIVE_MISMATCH",
      "门店不属于所选客户",
    );
    await expectApiError(
      createManualWorkOrder(serviceActor, makeInput({ ...idsA, deviceId: idsB.deviceId })),
      409,
      "ARCHIVE_MISMATCH",
      "设备不属于所选门店",
    );
    await expectApiError(
      createManualWorkOrder(serviceActor, makeInput({ ...idsA, customerId: randomUUID() })),
      404,
      "CUSTOMER_NOT_FOUND",
    );
    await expectApiError(
      createManualWorkOrder(serviceActor, makeInput({ ...idsA, storeId: randomUUID() })),
      404,
      "STORE_NOT_FOUND",
    );
    await expectApiError(
      createManualWorkOrder(serviceActor, makeInput({ ...idsA, deviceId: randomUUID() })),
      404,
      "DEVICE_NOT_FOUND",
    );

    await updateCustomer(serviceActor.id, baseB.customer.id, { status: "DISABLED" });
    await expectApiError(
      createManualWorkOrder(serviceActor, makeInput(idsB)),
      409,
      "CUSTOMER_DISABLED",
    );
    await updateCustomer(serviceActor.id, baseB.customer.id, { status: "ACTIVE" });

    await updateStore(serviceActor.id, baseB.store.id, { status: "DISABLED" });
    await expectApiError(
      createManualWorkOrder(serviceActor, makeInput(idsB)),
      409,
      "STORE_DISABLED",
    );
    await updateStore(serviceActor.id, baseB.store.id, { status: "ACTIVE" });

    await updateDevice(serviceActor.id, baseB.device.id, { status: "RETIRED" });
    await expectApiError(
      createManualWorkOrder(serviceActor, makeInput(idsB)),
      409,
      "DEVICE_NOT_ACTIVE",
    );

    const orderCount = await db.query(
      "SELECT count(*)::int AS count FROM work_orders WHERE customer_id = ANY($1::uuid[])",
      [[baseA.customer.id, baseB.customer.id]],
    );
    expect(orderCount.rows[0].count).toBe(0);
  });
});

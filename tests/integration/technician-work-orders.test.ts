import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import {
  createCustomer,
  createStore,
  updateCustomer,
  updateStore,
} from "../../src/modules/customers/service";
import { createDevice, updateDevice } from "../../src/modules/devices/service";
import {
  TECHNICIAN_SELF_DISPATCH_MARKER,
  TECHNICIAN_WORK_ORDER_EVENT_ACTION,
  createTechnicianWorkOrder,
  type TechnicianWorkOrderActor,
} from "../../src/modules/work-orders/technician-create-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T210${randomUUID().slice(0, 8).toUpperCase()}`;
const workOrderIds = new Set<string>();
const actorIds: string[] = [];

async function createActor(
  role: "TECHNICIAN" | "ADMIN" | "CUSTOMER_SERVICE" | "WAREHOUSE" = "TECHNICIAN",
  options: { name?: string; workerType?: WorkerType; status?: "ACTIVE" | "DISABLED" } = {},
): Promise<TechnicianWorkOrderActor> {
  const id = randomUUID();
  const name = options.name ?? "自助建单维修员";
  await db.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, created_at, updated_at)
     VALUES ($1, $2, 'test-hash', $3, $4::"UserRole", $5, $6::"UserStatus", 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [
      id,
      `tech-create-test-${randomUUID()}`,
      name,
      role,
      role === "TECHNICIAN" ? (options.workerType ?? "INTERNAL") : null,
      options.status ?? "ACTIVE",
    ],
  );
  actorIds.push(id);
  return { id, name, role };
}

async function createBase(actorId: string, suffix: string) {
  const customer = await createCustomer(actorId, {
    customerCode: `${prefix}-CUST-${suffix}`,
    name: `${prefix}-客户-${suffix}`,
    contactName: `${prefix}-客户联系人`,
    contactPhone: "13800002100",
    notes: `${prefix}-内部备注`,
  });
  const store = await createStore(actorId, {
    customerId: customer.id,
    storeCode: `${prefix}-STORE-${suffix}`,
    name: `${prefix}-门店-${suffix}`,
    address: `${prefix}-地址-${suffix}`,
    contactName: `${prefix}-门店联系人`,
    contactPhone: "13900002100",
  });
  const device = await createDevice(actorId, {
    storeId: store.id,
    deviceCode: `${prefix}-DEV-${suffix}`,
    serialNo: `${prefix}-${suffix}-SN`,
    brand: "自助建单测试品牌",
    productSeries: `自助建单系列-${suffix}`,
    model: `自助建单型号-${suffix}`,
    installedAt: "2026-01-10",
    warrantyStart: "2026-01-10",
    warrantyEnd: "2029-01-09",
  });
  return { customer, store, device };
}

function makeInput(serialNo: string, overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    orderType: "REPAIR",
    serialNo,
    contactName: "现场联系人",
    contactPhone: "13800002101",
    storeNameInput: `${prefix}-现场门店快照`,
    serviceAddress: `${prefix}-现场地址快照`,
    faultDescription: "设备无法开机，需要现场维修",
    expectedVisitAt: "2026-12-24T09:30",
    priority: "HIGH",
    serviceType: "IN_WARRANTY",
    handlingMethod: "ONSITE",
    feeAmount: "120.5",
    ...overrides,
  };
}

async function getOrderRow(workOrderId: string) {
  const result = await db.query(
    `SELECT order_no, order_type, source, creator_type, created_by, creator_name_snapshot,
            customer_id, store_id, device_id, store_name_input, serial_no_snapshot,
            product_series, product_model, status, contact_name, contact_phone, service_address,
            fault_description, priority, expected_visit_at, service_type, handling_method,
            fee_amount::text AS fee_amount, assignee_id, dispatched_by, dispatched_at,
            confirmed_by, confirmed_at, accepted_at, version, created_at, updated_at
     FROM work_orders WHERE id = $1`,
    [workOrderId],
  );
  return result.rows[0] as Record<string, unknown>;
}

async function getEvents(workOrderId: string) {
  const result = await db.query(
    "SELECT * FROM work_order_events WHERE work_order_id = $1 ORDER BY created_at ASC, action ASC",
    [workOrderId],
  );
  return result.rows as Array<Record<string, unknown>>;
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

async function countOrdersForSerial(serialNo: string) {
  const result = await db.query(
    "SELECT count(*)::int AS count FROM work_orders WHERE serial_no_snapshot = $1",
    [serialNo],
  );
  return result.rows[0].count as number;
}

describe("technician mobile self-service work order creation", () => {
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

  it("atomically creates REPAIR order in PENDING_ACCEPT with self assignee, auto dispatch and event", async () => {
    const admin = await createActor("ADMIN", { name: "档案管理员" });
    const technician = await createActor("TECHNICIAN", { name: "内部维修张工", workerType: "INTERNAL" });
    const base = await createBase(admin.id, "REPAIR");
    const now = new Date("2026-12-24T06:00:00.000Z");

    const created = await createTechnicianWorkOrder(
      technician,
      makeInput(`  ${base.device.serialNo.toLowerCase()}  `),
      now,
    );
    workOrderIds.add(created.id);

    expect(created.orderNo).toMatch(/^WO-20261224-[A-Z0-9]{6}$/);
    expect(created).toMatchObject({
      orderType: "REPAIR",
      source: "TECHNICIAN_MANUAL",
      status: "PENDING_ACCEPT",
      priority: "HIGH",
      creatorType: "USER",
      creatorNameSnapshot: "内部维修张工",
      assigneeId: technician.id,
      dispatchedBy: technician.id,
      dispatchedAt: now.toISOString(),
      customerId: base.customer.id,
      storeId: base.store.id,
      deviceId: base.device.id,
      storeNameInput: `${prefix}-现场门店快照`,
      serviceAddress: `${prefix}-现场地址快照`,
      serialNoSnapshot: base.device.serialNo,
      productSeries: "自助建单系列-REPAIR",
      productModel: "自助建单型号-REPAIR",
      contactName: "现场联系人",
      contactPhone: "13800002101",
      faultDescription: "设备无法开机，需要现场维修",
      expectedVisitAt: "2026-12-24T01:30:00.000Z",
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
      feeAmount: "120.50",
      version: 0,
      createdAt: now.toISOString(),
    });

    const row = await getOrderRow(created.id);
    expect(row).toMatchObject({
      order_no: created.orderNo,
      order_type: "REPAIR",
      source: "TECHNICIAN_MANUAL",
      creator_type: "USER",
      created_by: technician.id,
      creator_name_snapshot: "内部维修张工",
      customer_id: base.customer.id,
      store_id: base.store.id,
      device_id: base.device.id,
      serial_no_snapshot: base.device.serialNo,
      status: "PENDING_ACCEPT",
      assignee_id: technician.id,
      dispatched_by: technician.id,
      confirmed_by: null,
      confirmed_at: null,
      accepted_at: null,
      version: 0,
      fee_amount: "120.50",
    } as Record<string, unknown>);
    expect((row.created_at as Date).toISOString()).toBe(now.toISOString());
    expect((row.updated_at as Date).toISOString()).toBe(now.toISOString());
    expect((row.dispatched_at as Date).toISOString()).toBe(now.toISOString());

    const events = await getEvents(created.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: TECHNICIAN_WORK_ORDER_EVENT_ACTION,
      from_status: null,
      to_status: "PENDING_ACCEPT",
      from_assignee_id: null,
      to_assignee_id: technician.id,
      actor_id: technician.id,
      actor_name_snapshot: "内部维修张工",
      reason: TECHNICIAN_SELF_DISPATCH_MARKER,
    });
    expect((events[0].created_at as Date).toISOString()).toBe(now.toISOString());

    const archived = await db.query(
      "SELECT notes FROM customers WHERE id = $1",
      [base.customer.id],
    );
    expect(archived.rows[0].notes).toBe(`${prefix}-内部备注`);
  });

  it("supports outsourced technicians with identical self-assignment behavior", async () => {
    const admin = await createActor("ADMIN");
    const outsourced = await createActor("TECHNICIAN", { name: "外包维修李工", workerType: "OUTSOURCED" });
    const base = await createBase(admin.id, "OUTSOURCED");

    const created = await createTechnicianWorkOrder(outsourced, makeInput(base.device.serialNo));
    workOrderIds.add(created.id);

    expect(created).toMatchObject({
      source: "TECHNICIAN_MANUAL",
      status: "PENDING_ACCEPT",
      creatorNameSnapshot: "外包维修李工",
      assigneeId: outsourced.id,
      dispatchedBy: outsourced.id,
    });
    const events = await getEvents(created.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: TECHNICIAN_WORK_ORDER_EVENT_ACTION,
      to_assignee_id: outsourced.id,
      actor_id: outsourced.id,
      reason: TECHNICIAN_SELF_DISPATCH_MARKER,
    });
  });

  it("applies inspection and installation type rules and defaults", async () => {
    const admin = await createActor("ADMIN");
    const technician = await createActor("TECHNICIAN", { name: "类型规则维修员" });
    const base = await createBase(admin.id, "TYPE");

    const inspection = await createTechnicianWorkOrder(technician, makeInput(base.device.serialNo, {
      orderType: "INSPECTION",
      faultDescription: "例行巡检：检查扫码与打印模块",
      serviceType: null,
      handlingMethod: null,
      feeAmount: null,
    }));
    workOrderIds.add(inspection.id);
    expect(inspection).toMatchObject({
      orderType: "INSPECTION",
      source: "TECHNICIAN_MANUAL",
      status: "PENDING_ACCEPT",
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: null,
      assigneeId: technician.id,
      dispatchedBy: technician.id,
    });

    const installation = await createTechnicianWorkOrder(technician, makeInput(base.device.serialNo, {
      orderType: "INSTALLATION",
      faultDescription: "安装新收银机并完成基础验收",
      serviceType: undefined,
      handlingMethod: null,
      feeAmount: "0",
    }));
    workOrderIds.add(installation.id);
    expect(installation).toMatchObject({
      orderType: "INSTALLATION",
      source: "TECHNICIAN_MANUAL",
      status: "PENDING_ACCEPT",
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: "0.00",
      assigneeId: technician.id,
      dispatchedBy: technician.id,
    });
    const events = await getEvents(installation.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      action: TECHNICIAN_WORK_ORDER_EVENT_ACTION,
      to_status: "PENDING_ACCEPT",
      to_assignee_id: technician.id,
    });
  });

  it("rejects unmatched, retired or disabled-archive SNs and creates nothing", async () => {
    const admin = await createActor("ADMIN");
    const technician = await createActor("TECHNICIAN");
    const base = await createBase(admin.id, "STATUS");

    await expectApiError(
      createTechnicianWorkOrder(technician, makeInput(`${prefix}-MISSING-SN`)),
      404,
      "DEVICE_NOT_FOUND",
      "未匹配启用设备",
    );
    expect(await countOrdersForSerial(`${prefix}-MISSING-SN`)).toBe(0);

    await updateDevice(admin.id, base.device.id, { status: "RETIRED" });
    await expectApiError(
      createTechnicianWorkOrder(technician, makeInput(base.device.serialNo)),
      404,
      "DEVICE_NOT_FOUND",
    );
    expect(await countOrdersForSerial(base.device.serialNo)).toBe(0);

    const storeBase = await createBase(admin.id, "STORE");
    await updateStore(admin.id, storeBase.store.id, { status: "DISABLED" });
    await expectApiError(
      createTechnicianWorkOrder(technician, makeInput(storeBase.device.serialNo)),
      404,
      "DEVICE_NOT_FOUND",
    );
    expect(await countOrdersForSerial(storeBase.device.serialNo)).toBe(0);

    const customerBase = await createBase(admin.id, "CUST");
    await updateCustomer(admin.id, customerBase.customer.id, { status: "DISABLED" });
    await expectApiError(
      createTechnicianWorkOrder(technician, makeInput(customerBase.device.serialNo)),
      404,
      "DEVICE_NOT_FOUND",
    );
    expect(await countOrdersForSerial(customerBase.device.serialNo)).toBe(0);
  });

  it("rejects non-technicians, disabled technicians and forged payload fields without creating records", async () => {
    const admin = await createActor("ADMIN");
    const technician = await createActor("TECHNICIAN");
    const base = await createBase(admin.id, "AUTH");

    for (const role of ["ADMIN", "CUSTOMER_SERVICE", "WAREHOUSE"] as const) {
      const actor = await createActor(role);
      await expectApiError(
        createTechnicianWorkOrder(actor, makeInput(base.device.serialNo)),
        403,
        "FORBIDDEN",
      );
    }

    const disabled = await createActor("TECHNICIAN", { status: "DISABLED" });
    await expectApiError(
      createTechnicianWorkOrder(disabled, makeInput(base.device.serialNo)),
      403,
      "FORBIDDEN",
    );

    await expect(createTechnicianWorkOrder(technician, makeInput(base.device.serialNo, {
      orderType: "REPAIR",
      serviceType: "",
      handlingMethod: "ONSITE",
    }))).rejects.toThrow();
    await expect(createTechnicianWorkOrder(technician, makeInput(base.device.serialNo, {
      customerId: base.customer.id,
    }))).rejects.toThrow();
    await expect(createTechnicianWorkOrder(technician, makeInput(base.device.serialNo, {
      assigneeId: admin.id,
    }))).rejects.toThrow();
    expect(await countOrdersForSerial(base.device.serialNo)).toBe(0);
  });
});

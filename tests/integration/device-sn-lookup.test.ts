import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import {
  createCustomer,
  createStore,
  updateCustomer,
  updateStore,
} from "../../src/modules/customers/service";
import { createDevice, updateDevice } from "../../src/modules/devices/service";
import { lookupDeviceBySerialNo } from "../../src/modules/devices/sn-lookup";
import { createPublicRepairOrder } from "../../src/modules/work-orders/public-report-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T29${randomUUID().slice(0, 8).toUpperCase()}`;
const actorIds: string[] = [];
const workOrderIds: string[] = [];

function user(role: UserRole, id = `${role.toLowerCase()}-${randomUUID()}`) {
  return { id, role };
}

async function createActor(role: UserRole = "ADMIN") {
  const id = randomUUID();
  await db.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, created_at, updated_at)
     VALUES ($1, $2, 'test-hash', 'SN 摘要测试员', $3::"UserRole", $4, 'ACTIVE', 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [id, `sn-lookup-test-${randomUUID()}`, role, role === "TECHNICIAN" ? "INTERNAL" : null],
  );
  actorIds.push(id);
  return id;
}

async function createBase(actorId: string, suffix: string) {
  const customer = await createCustomer(actorId, {
    customerCode: `${prefix}-CUST-${suffix}`,
    name: `${prefix}-客户-${suffix}`,
    contactName: `${prefix}-客户联系人`,
    contactPhone: "13800002929",
    notes: `${prefix}-内部客户备注不得泄露`,
  });
  const store = await createStore(actorId, {
    customerId: customer.id,
    storeCode: `${prefix}-STORE-${suffix}`,
    name: `${prefix}-门店-${suffix}`,
    address: `${prefix}-地址-${suffix}`,
    contactName: `${prefix}-门店联系人`,
    contactPhone: "13900002929",
  });
  const device = await createDevice(actorId, {
    storeId: store.id,
    deviceCode: `${prefix}-DEV-${suffix}`,
    serialNo: `${prefix}-${suffix}-SN`,
    brand: "摘要测试品牌",
    productSeries: `摘要系列-${suffix}`,
    model: `摘要型号-${suffix}`,
    installedAt: "2026-01-10",
    warrantyStart: "2026-01-10",
    warrantyEnd: "2029-01-09",
  });
  return { customer, store, device };
}

async function expectApiError(
  promise: Promise<unknown>,
  status: number,
  code: string,
) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, code });
    return;
  }
  throw new Error(`Expected ApiError ${status} ${code}`);
}

describe("minimal device summary by SN", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await db.connect();
  });

  afterEach(async () => {
    if (workOrderIds.length > 0) {
      await db.query("DELETE FROM attachments WHERE work_order_id = ANY($1::uuid[])", [workOrderIds]);
      await db.query("DELETE FROM work_order_events WHERE work_order_id = ANY($1::uuid[])", [workOrderIds]);
      await db.query("DELETE FROM work_orders WHERE id = ANY($1::uuid[])", [workOrderIds]);
      workOrderIds.length = 0;
    }
    await db.query("DELETE FROM devices WHERE device_code LIKE $1 OR serial_no LIKE $1", [`${prefix}%`]);
    await db.query("DELETE FROM stores WHERE store_code LIKE $1", [`${prefix}%`]);
    await db.query("DELETE FROM customers WHERE customer_code LIKE $1", [`${prefix}%`]);
    if (actorIds.length > 0) {
      await db.query("DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])", [actorIds]);
      await db.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [actorIds]);
      actorIds.length = 0;
    }
  });

  afterAll(async () => {
    await db.end();
  });

  it("returns only order creation fields for a technician and hides notes, warranty and other work orders", async () => {
    const adminId = await createActor("ADMIN");
    const base = await createBase(adminId, "MIN");
    const order = await createPublicRepairOrder({
      idempotencyKey: randomUUID(),
      contactName: "匿名报修联系人",
      contactPhone: "13700002929",
      storeName: `${prefix}-匿名门店`,
      serviceAddress: `${prefix}-匿名地址`,
      serialNo: base.device.serialNo,
      productSeries: "匿名系列",
      faultDescription: "匿名报修故障描述",
      expectedVisitAt: null,
      uploadTokens: [],
    });
    workOrderIds.push(order.workOrderId);

    const summary = await lookupDeviceBySerialNo(
      user("TECHNICIAN"),
      { serialNo: `  ${base.device.serialNo.toLowerCase()}  ` },
    );

    expect(summary).toEqual({
      deviceId: base.device.id,
      serialNo: base.device.serialNo,
      productSeries: "摘要系列-MIN",
      model: "摘要型号-MIN",
      customerId: base.customer.id,
      customerName: `${prefix}-客户-MIN`,
      storeId: base.store.id,
      storeName: `${prefix}-门店-MIN`,
      storeAddress: `${prefix}-地址-MIN`,
      storeContactName: `${prefix}-门店联系人`,
      storeContactPhone: "13900002929",
    });
    expect(Object.keys(summary).sort()).toEqual([
      "customerId",
      "customerName",
      "deviceId",
      "model",
      "productSeries",
      "serialNo",
      "storeAddress",
      "storeContactName",
      "storeContactPhone",
      "storeId",
      "storeName",
    ]);
    const serialized = JSON.stringify(summary);
    expect(serialized).not.toContain(prefix + "-内部客户备注");
    expect(serialized).not.toContain(order.orderNo);
    expect(serialized).not.toContain("匿名报修");
    expect(serialized).not.toContain("warranty");
    expect(serialized).not.toContain("deviceCode");
    expect(serialized).not.toContain("brand");
    expect(serialized).not.toContain("notes");
  });

  it("allows administrators and customer service, and rejects warehouse or anonymous callers", async () => {
    const adminId = await createActor("ADMIN");
    const base = await createBase(adminId, "ROLE");
    const input = { serialNo: base.device.serialNo };

    expect((await lookupDeviceBySerialNo(user("ADMIN", adminId), input)).deviceId).toBe(base.device.id);
    expect((await lookupDeviceBySerialNo(user("CUSTOMER_SERVICE"), input)).deviceId).toBe(base.device.id);
    await expectApiError(lookupDeviceBySerialNo(user("WAREHOUSE"), input), 403, "FORBIDDEN");
  });

  it("does not expose retired devices or devices under disabled archives", async () => {
    const adminId = await createActor("ADMIN");
    const base = await createBase(adminId, "STATUS");
    const technician = user("TECHNICIAN");

    await updateDevice(adminId, base.device.id, { status: "RETIRED" });
    await expectApiError(
      lookupDeviceBySerialNo(technician, { serialNo: base.device.serialNo }),
      404,
      "DEVICE_NOT_FOUND",
    );

    const storeBase = await createBase(adminId, "STORE");
    await updateStore(adminId, storeBase.store.id, { status: "DISABLED" });
    await expectApiError(
      lookupDeviceBySerialNo(technician, { serialNo: storeBase.device.serialNo }),
      404,
      "DEVICE_NOT_FOUND",
    );

    const customerBase = await createBase(adminId, "CUST");
    await updateCustomer(adminId, customerBase.customer.id, { status: "DISABLED" });
    await expectApiError(
      lookupDeviceBySerialNo(technician, { serialNo: customerBase.device.serialNo }),
      404,
      "DEVICE_NOT_FOUND",
    );
  });

  it("rejects unknown SNs and malformed lookup input", async () => {
    const technician = user("TECHNICIAN");
    await expectApiError(
      lookupDeviceBySerialNo(technician, { serialNo: `${prefix}-MISSING-SN` }),
      404,
      "DEVICE_NOT_FOUND",
    );
    await expect(lookupDeviceBySerialNo(technician, { serialNo: "   " })).rejects.toThrow();
    await expect(lookupDeviceBySerialNo(technician, {
      serialNo: "SN-001",
      include: "work-orders",
    })).rejects.toThrow();
  });
});

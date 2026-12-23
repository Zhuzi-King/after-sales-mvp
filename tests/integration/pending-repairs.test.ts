import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createCustomer, createStore, updateStore } from "../../src/modules/customers/service";
import { createDevice, updateDevice } from "../../src/modules/devices/service";
import { listPendingRepairOrders } from "../../src/modules/work-orders/pending-review-service";
import { createPublicRepairOrder } from "../../src/modules/work-orders/public-report-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T26${randomUUID().slice(0, 8).toUpperCase()}`;
const workOrderIds = new Set<string>();
const actorIds: string[] = [];

function makeInput(overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    contactName: "待确认报修联系人",
    contactPhone: "13800000000",
    storeName: `${prefix}-客户填写门店`,
    serviceAddress: `${prefix}-客户填写地址`,
    serialNo: `${prefix}-SN-${randomUUID().slice(0, 6)}`,
    productSeries: "客户填写系列",
    faultDescription: "屏幕无法触摸，重启无效",
    expectedVisitAt: null,
    ...overrides,
  };
}

async function createOrder(input: Record<string, unknown>, now = new Date()) {
  const result = await createPublicRepairOrder(input, now);
  workOrderIds.add(result.workOrderId);
  return result;
}

async function addAttachment(workOrderId: string) {
  const id = randomUUID();
  await db.query(
    `INSERT INTO attachments (id, work_order_id, part_id, category, storage_key, original_name, mime_type, size_bytes)
     VALUES ($1, $2, NULL, 'REPORT', $3, '现场照片.png', 'image/png', 68)`,
    [id, workOrderId, `${prefix}-attachments/${id}.png`],
  );
}

async function updateOrderStatus(workOrderId: string, status: string) {
  await db.query("UPDATE work_orders SET status = $1::\"WorkOrderStatus\", updated_at = CURRENT_TIMESTAMP WHERE id = $2", [status, workOrderId]);
}

async function updateOrderSerial(workOrderId: string, serialNo: string) {
  await db.query("UPDATE work_orders SET serial_no_snapshot = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2", [serialNo, workOrderId]);
}

async function createActor() {
  const id = randomUUID();
  await db.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, updated_at)
     VALUES ($1, $2, 'test-hash', '待确认报修测试员', 'ADMIN', NULL, 'ACTIVE', 0, CURRENT_TIMESTAMP)`,
    [id, `pending-test-${randomUUID()}`],
  );
  actorIds.push(id);
  return id;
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
  return { customer, store };
}

describe("customer service pending repair list", () => {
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

  it("returns complete snapshots, SN status, archive comparison and photo counts", async () => {
    const actorId = await createActor();
    const { customer, store } = await createBase(actorId, "SNAP");
    const activeDevice = await createDevice(actorId, {
      storeId: store.id,
      deviceCode: `${prefix}-DEV-ACTIVE`,
      serialNo: `${prefix}-SNAP-ACTIVE-SN`,
      brand: "测试品牌",
      productSeries: "原始产品系列",
      model: "原始型号",
    });

    const rawActiveSerial = `  ${(`${prefix}-SNAP-ACTIVE-SN`).toLowerCase()}  `;
    const matched = await createOrder(makeInput({
      serialNo: rawActiveSerial,
      storeName: `${prefix}-客户填写门店`,
      serviceAddress: `${prefix}-客户填写地址`,
      productSeries: "客户填写系列",
      faultDescription: "扫码后屏幕不亮",
      expectedVisitAt: "2026-12-24T09:30",
    }));
    await addAttachment(matched.workOrderId);
    await updateStore(actorId, store.id, {
      name: `${prefix}-更新档案门店`,
      address: `${prefix}-更新档案地址`,
    });
    await updateDevice(actorId, activeDevice.id, {
      productSeries: "更新产品系列",
      model: "更新型号",
    });

    const matchedResult = await listPendingRepairOrders({ serialNo: `${prefix}-SNAP-ACTIVE-SN` });
    const matchedOrder = matchedResult.workOrders.find((order) => order.id === matched.workOrderId);
    expect(matchedOrder).toMatchObject({
      orderNo: matched.orderNo,
      orderType: "REPAIR",
      source: "CUSTOMER_QR",
      status: "PENDING_CONFIRM",
      creatorType: "CUSTOMER",
      creatorNameSnapshot: "客户自助",
      contactName: "待确认报修联系人",
      contactPhone: "13800000000",
      storeNameInput: `${prefix}-客户填写门店`,
      serviceAddress: `${prefix}-客户填写地址`,
      serialNoSnapshot: rawActiveSerial.trim(),
      normalizedSerialNo: `${prefix}-SNAP-ACTIVE-SN`,
      productSeries: "原始产品系列",
      productModel: "原始型号",
      faultDescription: "扫码后屏幕不亮",
      customerId: customer.id,
      storeId: store.id,
      deviceId: activeDevice.id,
      snStatus: "MATCHED_ACTIVE",
      photoCount: 1,
      snapshotChecks: {
        storeNameMatches: false,
        serviceAddressMatches: false,
        productSeriesMatches: false,
        productModelMatches: false,
      },
      duplicateHint: {
        suspected: false,
        sameSerialNo: false,
        sameDevice: false,
        relatedOrders: [],
      },
    });
    expect(matchedOrder?.expectedVisitAt).toBe("2026-12-24T01:30:00.000Z");
    expect(matchedOrder?.device).toMatchObject({
      id: activeDevice.id,
      deviceCode: `${prefix}-DEV-ACTIVE`,
      serialNo: `${prefix}-SNAP-ACTIVE-SN`,
      productSeries: "更新产品系列",
      model: "更新型号",
      status: "ACTIVE",
      store: {
        id: store.id,
        name: `${prefix}-更新档案门店`,
        address: `${prefix}-更新档案地址`,
        customer: { id: customer.id, customerCode: `${prefix}-CUST-SNAP` },
      },
    });

    const unmatched = await createOrder(makeInput({
      serialNo: `${prefix}-UNMATCHED-SN`,
      productSeries: "客户自填未匹配系列",
    }));
    const unmatchedOrder = (await listPendingRepairOrders({ serialNo: `${prefix}-UNMATCHED-SN` }))
      .workOrders.find((order) => order.id === unmatched.workOrderId);
    expect(unmatchedOrder).toMatchObject({
      serialNoSnapshot: `${prefix}-UNMATCHED-SN`,
      productSeries: "客户自填未匹配系列",
      customerId: null,
      storeId: null,
      deviceId: null,
      snStatus: "UNMATCHED",
      device: null,
      snapshotChecks: null,
      photoCount: 0,
    });

    const retiredDevice = await createDevice(actorId, {
      storeId: store.id,
      deviceCode: `${prefix}-DEV-RETIRED`,
      serialNo: `${prefix}-SNAP-RETIRED-SN`,
      productSeries: "停用设备系列",
    });
    const retiredOrderCreated = await createOrder(makeInput({ serialNo: `${prefix}-snap-retired-sn` }));
    await updateDevice(actorId, retiredDevice.id, { status: "RETIRED" });
    const retiredOrder = (await listPendingRepairOrders({ serialNo: `${prefix}-SNAP-RETIRED-SN` }))
      .workOrders.find((order) => order.id === retiredOrderCreated.workOrderId);
    expect(retiredOrder).toMatchObject({
      deviceId: retiredDevice.id,
      snStatus: "MATCHED_RETIRED",
      device: { id: retiredDevice.id, status: "RETIRED" },
    });
  });

  it("filters pending repairs by status, SN and Beijing calendar dates with pagination", async () => {
    const orderA = await createOrder(
      makeInput({ serialNo: `${prefix}-DATE-A-SN` }),
      new Date("2026-12-20T15:59:59.000Z"),
    );
    const orderB = await createOrder(
      makeInput({ serialNo: `${prefix}-DATE-B-SN` }),
      new Date("2026-12-20T16:00:00.000Z"),
    );
    const orderC = await createOrder(
      makeInput({ serialNo: `${prefix}-DATE-C-SN` }),
      new Date("2026-12-22T03:00:00.000Z"),
    );
    await updateOrderStatus(orderB.workOrderId, "PENDING_DISPATCH");
    await updateOrderStatus(orderC.workOrderId, "CANCELLED");

    const all = await listPendingRepairOrders({ serialNo: prefix, pageSize: 100 });
    expect(all.total).toBe(3);
    expect(all.workOrders.map((order) => order.id).sort()).toEqual(
      [orderA.workOrderId, orderB.workOrderId, orderC.workOrderId].sort(),
    );

    expect((await listPendingRepairOrders({ serialNo: prefix, status: "PENDING_CONFIRM" }))
      .workOrders.map((order) => order.id)).toEqual([orderA.workOrderId]);
    expect((await listPendingRepairOrders({ serialNo: prefix, status: "PENDING_DISPATCH" }))
      .workOrders.map((order) => order.id)).toEqual([orderB.workOrderId]);
    expect((await listPendingRepairOrders({ serialNo: prefix, status: "CANCELLED" }))
      .workOrders.map((order) => order.id)).toEqual([orderC.workOrderId]);

    expect((await listPendingRepairOrders({
      serialNo: prefix,
      dateFrom: "2026-12-20",
      dateTo: "2026-12-20",
    })).workOrders.map((order) => order.id)).toEqual([orderA.workOrderId]);
    expect((await listPendingRepairOrders({
      serialNo: prefix,
      dateFrom: "2026-12-21",
      dateTo: "2026-12-21",
    })).workOrders.map((order) => order.id)).toEqual([orderB.workOrderId]);
    expect((await listPendingRepairOrders({
      serialNo: prefix,
      dateFrom: "2026-12-20",
      dateTo: "2026-12-21",
    })).workOrders.map((order) => order.id).sort()).toEqual(
      [orderA.workOrderId, orderB.workOrderId].sort(),
    );
    expect((await listPendingRepairOrders({ serialNo: prefix.toLowerCase() })).total).toBe(3);

    const pageOne = await listPendingRepairOrders({ serialNo: prefix, page: 1, pageSize: 1 });
    const pageTwo = await listPendingRepairOrders({ serialNo: prefix, page: 2, pageSize: 1 });
    expect(pageOne.total).toBe(3);
    expect(pageOne.workOrders.map((order) => order.id)).toEqual([orderC.workOrderId]);
    expect(pageTwo.workOrders.map((order) => order.id)).toEqual([orderB.workOrderId]);

    await expect(listPendingRepairOrders({ dateFrom: "2026-12-23", dateTo: "2026-12-22" })).rejects.toThrow();
    await expect(listPendingRepairOrders({ dateFrom: "2026-02-30" })).rejects.toThrow();
    await expect(listPendingRepairOrders({ status: "UNKNOWN" })).rejects.toThrow();
  });

  it("computes traceable duplicate hints only from unfinished same-SN or same-device orders", async () => {
    const sharedSerial = `${prefix}-DUP-SN`;
    const first = await createOrder(makeInput({ serialNo: `  ${sharedSerial.toLowerCase()}  ` }));
    const second = await createOrder(makeInput({ serialNo: sharedSerial }));
    const completed = await createOrder(makeInput({ serialNo: sharedSerial }));
    const cancelled = await createOrder(makeInput({ serialNo: sharedSerial }));
    await updateOrderStatus(completed.workOrderId, "COMPLETED");
    await updateOrderStatus(cancelled.workOrderId, "CANCELLED");
    const unrelated = await createOrder(makeInput({
      serialNo: `${prefix}-UNRELATED-SN`,
      contactName: "不应泄露联系人",
      contactPhone: "13911112222",
      storeName: "不应泄露门店",
      serviceAddress: "不应泄露地址",
      faultDescription: "不应泄露故障描述",
    }));

    const duplicateRows = await listPendingRepairOrders({ serialNo: sharedSerial, pageSize: 100 });
    const byId = new Map(duplicateRows.workOrders.map((order) => [order.id, order]));
    const firstOrder = byId.get(first.workOrderId)!;
    const secondOrder = byId.get(second.workOrderId)!;
    expect(firstOrder.duplicateHint).toMatchObject({
      suspected: true,
      sameSerialNo: true,
      sameDevice: false,
    });
    expect(firstOrder.duplicateHint.relatedOrders.map((order) => order.orderNo)).toEqual([second.orderNo]);
    expect(firstOrder.duplicateHint.relatedOrders[0]).toMatchObject({
      workOrderId: second.workOrderId,
      orderNo: second.orderNo,
      status: "PENDING_CONFIRM",
      source: "CUSTOMER_QR",
      matchReasons: ["SAME_SERIAL_NO"],
    });
    expect(Object.keys(firstOrder.duplicateHint.relatedOrders[0]).sort()).toEqual([
      "createdAt",
      "matchReasons",
      "orderNo",
      "source",
      "status",
      "workOrderId",
    ]);
    expect(secondOrder.duplicateHint.relatedOrders.map((order) => order.orderNo)).toEqual([first.orderNo]);
    const hintOrderNos = [
      ...firstOrder.duplicateHint.relatedOrders.map((order) => order.orderNo),
      ...secondOrder.duplicateHint.relatedOrders.map((order) => order.orderNo),
    ];
    expect(hintOrderNos).not.toContain(completed.orderNo);
    expect(hintOrderNos).not.toContain(cancelled.orderNo);
    expect(JSON.stringify(firstOrder)).not.toContain(unrelated.orderNo);
    expect(JSON.stringify(firstOrder)).not.toContain("不应泄露联系人");
    expect(JSON.stringify(firstOrder)).not.toContain("13911112222");
    expect(JSON.stringify(firstOrder)).not.toContain("不应泄露门店");
    expect(JSON.stringify(firstOrder)).not.toContain("不应泄露故障描述");

    const unrelatedOrder = (await listPendingRepairOrders({ serialNo: `${prefix}-UNRELATED-SN` }))
      .workOrders.find((order) => order.id === unrelated.workOrderId);
    expect(unrelatedOrder?.duplicateHint).toEqual({
      suspected: false,
      sameSerialNo: false,
      sameDevice: false,
      relatedOrders: [],
    });
    expect(JSON.stringify(unrelatedOrder)).not.toContain(first.orderNo);
    expect(JSON.stringify(unrelatedOrder)).not.toContain(sharedSerial);

    const actorId = await createActor();
    const { store } = await createBase(actorId, "DUP");
    const device = await createDevice(actorId, {
      storeId: store.id,
      deviceCode: `${prefix}-DEV-DUP`,
      serialNo: `${prefix}-DUP-DEV-SN`,
      productSeries: "重复设备系列",
    });
    const deviceOrderFirst = await createOrder(makeInput({ serialNo: `${prefix}-dup-dev-sn` }));
    const deviceOrderSecond = await createOrder(makeInput({ serialNo: `${prefix}-dup-dev-sn` }));
    await updateOrderSerial(deviceOrderSecond.workOrderId, `${prefix}-ALT-SERIAL-SN`);

    const deviceRows = await listPendingRepairOrders({ serialNo: `${prefix}-DUP-DEV-SN`, pageSize: 100 });
    const deviceFirst = deviceRows.workOrders.find((order) => order.id === deviceOrderFirst.workOrderId)!;
    const deviceSecond = deviceRows.workOrders.find((order) => order.id === deviceOrderSecond.workOrderId)!;
    expect(deviceFirst.deviceId).toBe(device.id);
    expect(deviceSecond.deviceId).toBe(device.id);
    expect(deviceFirst.duplicateHint.relatedOrders).toEqual([expect.objectContaining({
      workOrderId: deviceOrderSecond.workOrderId,
      orderNo: deviceOrderSecond.orderNo,
      matchReasons: ["SAME_DEVICE"],
    })]);
    expect(deviceSecond.duplicateHint.relatedOrders).toEqual([expect.objectContaining({
      workOrderId: deviceOrderFirst.workOrderId,
      orderNo: deviceOrderFirst.orderNo,
      matchReasons: ["SAME_DEVICE"],
    })]);
  });
});

import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice, updateDevice } from "../../src/modules/devices/service";
import { listPendingRepairOrders } from "../../src/modules/work-orders/pending-review-service";
import { createPublicRepairOrder } from "../../src/modules/work-orders/public-report-service";
import {
  WORK_ORDER_EVENT_ACTIONS,
  cancelRepairOrder,
  confirmRepairOrder,
  updateRepairOrderReviewInfo,
  type ReviewActor,
} from "../../src/modules/work-orders/review-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T27${randomUUID().slice(0, 8).toUpperCase()}`;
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

async function createActor(name = "验收客服") {
  const id = randomUUID();
  await db.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, updated_at)
     VALUES ($1, $2, 'test-hash', $3, 'CUSTOMER_SERVICE', NULL, 'ACTIVE', 0, CURRENT_TIMESTAMP)`,
    [id, `review-test-${randomUUID()}`, name],
  );
  actorIds.push(id);
  return { id, name } satisfies ReviewActor;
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

async function getOrderRow(workOrderId: string) {
  const result = await db.query(
    `SELECT status, version, customer_id, store_id, device_id, confirmed_by, confirmed_at,
            cancel_type, cancel_reason, product_series, service_type, handling_method,
            fee_amount::text AS fee_amount
     FROM work_orders WHERE id = $1`,
    [workOrderId],
  );
  return result.rows[0] as {
    status: string;
    version: number;
    customer_id: string | null;
    store_id: string | null;
    device_id: string | null;
    confirmed_by: string | null;
    confirmed_at: Date | null;
    cancel_type: string | null;
    cancel_reason: string | null;
    product_series: string | null;
    service_type: string | null;
    handling_method: string | null;
    fee_amount: string | null;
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

describe("customer service repair review", () => {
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

  it("completes snapshots, auto-links a corrected SN and only confirms with complete data", async () => {
    const actor = await createActor();
    const { customer, store } = await createBase(actor.id, "FLOW");
    const device = await createDevice(actor.id, {
      storeId: store.id,
      deviceCode: `${prefix}-DEV-MATCH`,
      serialNo: `${prefix}-MATCH-SN`,
      productSeries: "档案系列",
      model: "档案型号",
    });

    const created = await createOrder(makeInput({
      serialNo: `${prefix}-WRONG-SN`,
      productSeries: null,
      faultDescription: "扫码无响应",
    }), new Date("2026-12-24T01:00:00.000Z"));

    const incomplete = await expectApiError(
      confirmRepairOrder(actor, created.workOrderId, { version: 0 }),
      409,
      "WORK_ORDER_INCOMPLETE",
    );
    expect(incomplete.message).toContain("关联设备档案");
    expect(incomplete.message).toContain("产品系列");
    expect(incomplete.message).toContain("服务类型");
    expect(incomplete.message).toContain("处理方式");
    expect(await getOrderRow(created.workOrderId)).toMatchObject({ status: "PENDING_CONFIRM", version: 0 });
    expect((await getEvents(created.workOrderId)).map((event) => event.action)).toEqual(["CUSTOMER_SUBMIT"]);

    const updateTime = new Date("2026-12-24T02:00:00.000Z");
    const updated = await updateRepairOrderReviewInfo(actor, created.workOrderId, {
      version: 0,
      contactName: "张现场",
      contactPhone: "13900001111",
      storeNameInput: `${prefix}-核对门店`,
      serviceAddress: `${prefix}-核对地址`,
      serialNoSnapshot: ` ${prefix}-match-sn `,
      productSeries: "补齐系列",
      productModel: "补齐型号",
      expectedVisitAt: "2026-12-24T09:30",
      priority: "HIGH",
      serviceType: "OUT_OF_WARRANTY",
      handlingMethod: "REMOTE",
      feeAmount: "120.5",
    }, updateTime);

    expect(updated).toMatchObject({
      status: "PENDING_CONFIRM",
      version: 1,
      contactName: "张现场",
      contactPhone: "13900001111",
      storeNameInput: `${prefix}-核对门店`,
      serviceAddress: `${prefix}-核对地址`,
      serialNoSnapshot: `${prefix}-match-sn`,
      normalizedSerialNo: `${prefix}-MATCH-SN`,
      productSeries: "补齐系列",
      productModel: "补齐型号",
      expectedVisitAt: "2026-12-24T01:30:00.000Z",
      priority: "HIGH",
      serviceType: "OUT_OF_WARRANTY",
      handlingMethod: "REMOTE",
      feeAmount: "120.50",
      customerId: customer.id,
      storeId: store.id,
      deviceId: device.id,
      snStatus: "MATCHED_ACTIVE",
      device: { id: device.id, serialNo: `${prefix}-MATCH-SN` },
    });
    let events = await getEvents(created.workOrderId);
    expect(events.map((event) => event.action)).toEqual(["CUSTOMER_SUBMIT", WORK_ORDER_EVENT_ACTIONS.serviceUpdateInfo]);
    expect(events[1]).toMatchObject({
      action: "SERVICE_UPDATE_INFO",
      from_status: "PENDING_CONFIRM",
      to_status: "PENDING_CONFIRM",
      actor_id: actor.id,
      actor_name_snapshot: "验收客服",
    });
    expect(events[1].reason).toContain("设备 SN");
    expect(events[1].reason).toContain("关联设备");
    expect(events[1].created_at.toISOString()).toBe(updateTime.toISOString());

    const unchanged = await updateRepairOrderReviewInfo(actor, created.workOrderId, {
      version: 1,
      contactName: "张现场",
      contactPhone: "13900001111",
      storeNameInput: `${prefix}-核对门店`,
      serviceAddress: `${prefix}-核对地址`,
      serialNoSnapshot: `${prefix}-match-sn`,
      productSeries: "补齐系列",
      productModel: "补齐型号",
      expectedVisitAt: "2026-12-24T09:30",
      priority: "HIGH",
      serviceType: "OUT_OF_WARRANTY",
      handlingMethod: "REMOTE",
      feeAmount: "120.50",
    }, new Date("2026-12-24T02:05:00.000Z"));
    expect(unchanged.version).toBe(1);
    expect(await getEvents(created.workOrderId)).toHaveLength(2);

    await expectApiError(
      confirmRepairOrder(actor, created.workOrderId, { version: 0 }),
      409,
      "WORK_ORDER_VERSION_CONFLICT",
    );

    const confirmTime = new Date("2026-12-24T03:00:00.000Z");
    const confirmed = await confirmRepairOrder(actor, created.workOrderId, { version: 1 }, confirmTime);
    expect(confirmed).toMatchObject({
      orderNo: created.orderNo,
      status: "PENDING_DISPATCH",
      version: 2,
      confirmedAt: confirmTime.toISOString(),
      deviceId: device.id,
      customerId: customer.id,
      storeId: store.id,
    });
    expect(await getOrderRow(created.workOrderId)).toMatchObject({
      status: "PENDING_DISPATCH",
      version: 2,
      confirmed_by: actor.id,
      customer_id: customer.id,
      store_id: store.id,
      device_id: device.id,
    });
    events = await getEvents(created.workOrderId);
    expect(events.map((event) => event.action)).toEqual([
      "CUSTOMER_SUBMIT",
      "SERVICE_UPDATE_INFO",
      "SERVICE_CONFIRM",
    ]);
    expect(events[2]).toMatchObject({
      action: "SERVICE_CONFIRM",
      from_status: "PENDING_CONFIRM",
      to_status: "PENDING_DISPATCH",
      actor_id: actor.id,
      actor_name_snapshot: "验收客服",
      reason: null,
    });
    expect(events[2].created_at.toISOString()).toBe(confirmTime.toISOString());

    await expectApiError(confirmRepairOrder(actor, created.workOrderId, { version: 2 }), 409, "INVALID_WORK_ORDER_STATE");
    await expectApiError(
      updateRepairOrderReviewInfo(actor, created.workOrderId, { version: 2, productSeries: "不能再改" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      cancelRepairOrder(actor, created.workOrderId, { version: 2, cancelType: "OTHER", cancelReason: "不能作废" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );

    const dispatchList = await listPendingRepairOrders({ status: "PENDING_DISPATCH", serialNo: `${prefix}-MATCH-SN` });
    expect(dispatchList.workOrders).toHaveLength(1);
    expect(dispatchList.workOrders[0]).toMatchObject({
      id: created.workOrderId,
      orderNo: created.orderNo,
      status: "PENDING_DISPATCH",
      version: 2,
      confirmedAt: confirmTime.toISOString(),
    });
  });

  it("validates manual device linking, unlink on SN correction and ownership consistency", async () => {
    const actor = await createActor();
    const { store } = await createBase(actor.id, "LINK");

    const lateOrder = await createOrder(makeInput({ serialNo: `${prefix}-late-sn` }));
    expect((await getOrderRow(lateOrder.workOrderId)).device_id).toBeNull();
    const lateDevice = await createDevice(actor.id, {
      storeId: store.id,
      deviceCode: `${prefix}-DEV-LATE`,
      serialNo: `${prefix}-LATE-SN`,
      productSeries: "后建档系列",
    });
    const linkedLate = await updateRepairOrderReviewInfo(actor, lateOrder.workOrderId, {
      version: 0,
      productSeries: "客服补齐系列",
    });
    expect(linkedLate).toMatchObject({
      version: 1,
      deviceId: lateDevice.id,
      storeId: store.id,
      snStatus: "MATCHED_ACTIVE",
      productSeries: "客服补齐系列",
    });

    const manualOrder = await createOrder(makeInput({ serialNo: `${prefix}-EXPLICIT-SN` }));
    const otherDevice = await createDevice(actor.id, {
      storeId: store.id,
      deviceCode: `${prefix}-DEV-OTHER`,
      serialNo: `${prefix}-OTHER-DEVICE-SN`,
      productSeries: "其他设备系列",
    });
    await expectApiError(
      updateRepairOrderReviewInfo(actor, manualOrder.workOrderId, {
        version: 0,
        deviceId: otherDevice.id,
      }),
      409,
      "DEVICE_SERIAL_MISMATCH",
      `${prefix}-OTHER-DEVICE-SN`,
    );
    await expectApiError(
      updateRepairOrderReviewInfo(actor, manualOrder.workOrderId, {
        version: 0,
        deviceId: randomUUID(),
      }),
      404,
      "DEVICE_NOT_FOUND",
    );
    const retiredDevice = await createDevice(actor.id, {
      storeId: store.id,
      deviceCode: `${prefix}-DEV-RETIRED`,
      serialNo: `${prefix}-RETIRED-SN`,
      productSeries: "停用设备系列",
    });
    await updateDevice(actor.id, retiredDevice.id, { status: "RETIRED" });
    await expectApiError(
      updateRepairOrderReviewInfo(actor, manualOrder.workOrderId, {
        version: 0,
        serialNoSnapshot: `${prefix}-RETIRED-SN`,
        deviceId: retiredDevice.id,
      }),
      409,
      "DEVICE_NOT_ACTIVE",
    );
    expect(await getOrderRow(manualOrder.workOrderId)).toMatchObject({
      version: 0,
      device_id: null,
      status: "PENDING_CONFIRM",
    });

    const explicitLinked = await updateRepairOrderReviewInfo(actor, manualOrder.workOrderId, {
      version: 0,
      serialNoSnapshot: `${prefix}-OTHER-DEVICE-SN`,
      deviceId: otherDevice.id,
    });
    expect(explicitLinked).toMatchObject({
      version: 1,
      deviceId: otherDevice.id,
      storeId: store.id,
      snStatus: "MATCHED_ACTIVE",
    });

    const unlinked = await updateRepairOrderReviewInfo(actor, manualOrder.workOrderId, {
      version: 1,
      serialNoSnapshot: `${prefix}-NO-DEVICE-SN`,
    });
    expect(unlinked).toMatchObject({
      version: 2,
      serialNoSnapshot: `${prefix}-NO-DEVICE-SN`,
      customerId: null,
      storeId: null,
      deviceId: null,
      snStatus: "UNMATCHED",
    });
    const unlinkEvents = await getEvents(manualOrder.workOrderId);
    expect(unlinkEvents.at(-1)?.action).toBe("SERVICE_UPDATE_INFO");
    expect(unlinkEvents.at(-1)?.reason).toContain("解除设备关联");

    const matchedOrder = await createOrder(makeInput({ serialNo: `${prefix}-late-sn` }));
    await updateRepairOrderReviewInfo(actor, matchedOrder.workOrderId, {
      version: 0,
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
    });
    await updateDevice(actor.id, lateDevice.id, { serialNo: `${prefix}-LATE-SN-CHANGED` });
    const deviceChanged = await expectApiError(
      confirmRepairOrder(actor, matchedOrder.workOrderId, { version: 1 }),
      409,
      "WORK_ORDER_INCOMPLETE",
    );
    expect(deviceChanged.message).toContain("设备 SN 与设备档案一致");

    await db.query("UPDATE work_orders SET store_id = NULL, updated_at = CURRENT_TIMESTAMP WHERE id = $1", [matchedOrder.workOrderId]);
    await updateDevice(actor.id, lateDevice.id, { serialNo: `${prefix}-late-sn` });
    const ownershipMismatch = await expectApiError(
      confirmRepairOrder(actor, matchedOrder.workOrderId, { version: 1 }),
      409,
      "WORK_ORDER_INCOMPLETE",
    );
    expect(ownershipMismatch.message).toContain("门店归属与设备档案一致");
  });

  it("cancels with traceable reason and allows only one concurrent confirmation", async () => {
    const actor = await createActor("作废客服");
    const created = await createOrder(
      makeInput({ serialNo: `${prefix}-CANCEL-SN` }),
      new Date("2026-12-24T03:30:00.000Z"),
    );
    const cancelTime = new Date("2026-12-24T04:00:00.000Z");
    const cancelled = await cancelRepairOrder(actor, created.workOrderId, {
      version: 0,
      cancelType: "DUPLICATE",
      cancelReason: "  与已有工单重复  ",
    }, cancelTime);
    expect(cancelled).toMatchObject({
      orderNo: created.orderNo,
      status: "CANCELLED",
      version: 1,
      cancelType: "DUPLICATE",
      cancelReason: "与已有工单重复",
      confirmedAt: null,
    });
    expect(await getOrderRow(created.workOrderId)).toMatchObject({
      status: "CANCELLED",
      version: 1,
      cancel_type: "DUPLICATE",
      cancel_reason: "与已有工单重复",
      confirmed_by: null,
    });
    const events = await getEvents(created.workOrderId);
    expect(events.map((event) => event.action)).toEqual(["CUSTOMER_SUBMIT", "SERVICE_CANCEL"]);
    expect(events[1]).toMatchObject({
      action: "SERVICE_CANCEL",
      from_status: "PENDING_CONFIRM",
      to_status: "CANCELLED",
      actor_id: actor.id,
      actor_name_snapshot: "作废客服",
      reason: "与已有工单重复",
    });
    expect(events[1].created_at.toISOString()).toBe(cancelTime.toISOString());

    await expectApiError(
      cancelRepairOrder(actor, created.workOrderId, { version: 1, cancelType: "TEST", cancelReason: "再次作废" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(confirmRepairOrder(actor, created.workOrderId, { version: 1 }), 409, "INVALID_WORK_ORDER_STATE");
    await expectApiError(
      updateRepairOrderReviewInfo(actor, created.workOrderId, { version: 1, productSeries: "作废后修改" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    expect(await getEvents(created.workOrderId)).toHaveLength(2);

    const duplicateAfterCancel = await createOrder(makeInput({ serialNo: `${prefix}-CANCEL-SN` }));
    const dupList = await listPendingRepairOrders({ serialNo: `${prefix}-CANCEL-SN` });
    expect(dupList.workOrders.find((order) => order.id === duplicateAfterCancel.workOrderId)?.duplicateHint.suspected).toBe(false);

    const staleOrder = await createOrder(makeInput({ serialNo: `${prefix}-STALE-CANCEL-SN` }));
    await updateRepairOrderReviewInfo(actor, staleOrder.workOrderId, { version: 0, productSeries: "已补齐" });
    await expectApiError(
      cancelRepairOrder(actor, staleOrder.workOrderId, { version: 0, cancelType: "TEST", cancelReason: "版本过期" }),
      409,
      "WORK_ORDER_VERSION_CONFLICT",
    );

    const { store } = await createBase(actor.id, "CONCURRENT");
    const device = await createDevice(actor.id, {
      storeId: store.id,
      deviceCode: `${prefix}-DEV-CONC`,
      serialNo: `${prefix}-CONC-SN`,
      productSeries: "并发系列",
    });
    const concurrentOrder = await createOrder(makeInput({ serialNo: `${prefix}-CONC-SN` }));
    await updateRepairOrderReviewInfo(actor, concurrentOrder.workOrderId, {
      version: 0,
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
    });
    const results = await Promise.allSettled([
      confirmRepairOrder(actor, concurrentOrder.workOrderId, { version: 1 }, new Date("2026-12-24T05:00:00.000Z")),
      confirmRepairOrder(actor, concurrentOrder.workOrderId, { version: 1 }, new Date("2026-12-24T05:00:00.000Z")),
    ]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toBeInstanceOf(ApiError);
    expect((rejected[0].reason as ApiError).status).toBe(409);
    expect(["INVALID_WORK_ORDER_STATE", "WORK_ORDER_VERSION_CONFLICT"]).toContain((rejected[0].reason as ApiError).code);
    expect(await getOrderRow(concurrentOrder.workOrderId)).toMatchObject({
      status: "PENDING_DISPATCH",
      version: 2,
      device_id: device.id,
    });
    const confirmEvents = (await getEvents(concurrentOrder.workOrderId))
      .filter((event) => event.action === "SERVICE_CONFIRM");
    expect(confirmEvents).toHaveLength(1);
  });
});

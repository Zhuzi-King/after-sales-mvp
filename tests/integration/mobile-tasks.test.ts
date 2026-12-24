import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole, UserStatus, WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import { dispatchWorkOrder, reassignWorkOrder } from "../../src/modules/work-orders/dispatch-service";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";
import { getMobileTaskBoard } from "../../src/modules/work-orders/mobile-task-service";
import {
  acceptWorkOrder,
  startWorkOrderService,
} from "../../src/modules/work-orders/technician-operation-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T35${randomUUID().slice(0, 8).toUpperCase()}`;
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
    [id, `wo-mobile-task-test-${randomUUID()}`, name, role, workerType, status],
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
  description: string,
) {
  return {
    idempotencyKey: randomUUID(),
    orderType: "REPAIR",
    customerId: base.customer.id,
    storeId: base.store.id,
    deviceId: base.device.id,
    contactName: `${prefix}-联系人`,
    contactPhone: "13800003500",
    storeNameInput: `${prefix}-门店快照`,
    serviceAddress: `${prefix}-地址快照`,
    faultDescription: description,
    expectedVisitAt: "2026-12-30T09:30",
    priority: "HIGH",
    serviceType: "IN_WARRANTY",
    handlingMethod: "ONSITE",
    feeAmount: null,
  };
}

async function createOrder(
  actor: TestActor,
  base: Parameters<typeof manualInput>[0],
  description: string,
  now: Date,
) {
  const order = await createManualWorkOrder(actorPayload(actor), manualInput(base, description), now);
  workOrderIds.add(order.id);
  return order;
}

async function dispatchOrder(orderId: string, technician: TestActor, service: TestActor, now: Date) {
  return dispatchWorkOrder(
    actorPayload(service),
    orderId,
    { version: 0, technicianId: technician.id },
    now,
  );
}

async function acceptOrder(orderId: string, technician: TestActor, now: Date) {
  return acceptWorkOrder(actorPayload(technician), orderId, { version: 1 }, now);
}

async function startService(orderId: string, technician: TestActor, now: Date) {
  return startWorkOrderService(actorPayload(technician), orderId, { version: 2 }, now);
}

async function insertEvent(input: {
  workOrderId: string;
  action: string;
  fromStatus: string;
  toStatus: string;
  actorId: string;
  actorName: string;
  reason: string | null;
  createdAt: Date;
}) {
  await db.query(
    `INSERT INTO work_order_events
       (id, work_order_id, action, from_status, to_status, from_assignee_id, to_assignee_id,
        actor_id, actor_name_snapshot, reason, created_at)
     VALUES ($1, $2, $3, $4::"WorkOrderStatus", $5::"WorkOrderStatus", NULL, NULL, $6, $7, $8, $9)`,
    [
      randomUUID(),
      input.workOrderId,
      input.action,
      input.fromStatus,
      input.toStatus,
      input.actorId,
      input.actorName,
      input.reason,
      input.createdAt,
    ],
  );
}

async function setOrderStatus(
  orderId: string,
  status: string,
  options: { reviewNote?: string | null; reviewedBy?: string; completedAt?: Date; updatedAt: Date },
) {
  await db.query(
    `UPDATE work_orders
     SET status = $2::"WorkOrderStatus",
         review_note = $3,
         reviewed_by = $4,
         reviewed_at = $5,
         completed_at = $6,
         version = version + 1,
         updated_at = $7
     WHERE id = $1`,
    [
      orderId,
      status,
      options.reviewNote ?? null,
      options.reviewedBy ?? null,
      options.reviewedBy ? options.updatedAt : null,
      options.completedAt ?? null,
      options.updatedAt,
    ],
  );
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

describe("mobile task lists and views", () => {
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

  it("builds current, history, rejected and former-assignee views with isolation", async () => {
    const admin = await createActor("ADMIN", { name: "任务管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "任务客服" });
    const techInternal = await createActor("TECHNICIAN", { name: "内部任务维修员", workerType: "INTERNAL" });
    const techOutsourced = await createActor("TECHNICIAN", { name: "外包任务维修员", workerType: "OUTSOURCED" });
    const base = await createBase(admin.id, "BOARD");

    const acceptTask = await createOrder(admin, base, "待接单任务", new Date("2026-12-30T01:00:00.000Z"));
    await dispatchOrder(acceptTask.id, techInternal, service, new Date("2026-12-30T01:05:00.000Z"));

    const visitTask = await createOrder(admin, base, "待上门任务", new Date("2026-12-30T01:10:00.000Z"));
    await dispatchOrder(visitTask.id, techInternal, service, new Date("2026-12-30T01:15:00.000Z"));
    await acceptOrder(visitTask.id, techInternal, new Date("2026-12-30T01:20:00.000Z"));

    const serviceTask = await createOrder(admin, base, "服务中任务", new Date("2026-12-30T01:30:00.000Z"));
    await dispatchOrder(serviceTask.id, techInternal, service, new Date("2026-12-30T01:35:00.000Z"));
    await acceptOrder(serviceTask.id, techInternal, new Date("2026-12-30T01:40:00.000Z"));
    await startService(serviceTask.id, techInternal, new Date("2026-12-30T01:45:00.000Z"));

    const rejectedTask = await createOrder(admin, base, "验收驳回任务", new Date("2026-12-30T02:00:00.000Z"));
    await dispatchOrder(rejectedTask.id, techInternal, service, new Date("2026-12-30T02:05:00.000Z"));
    await acceptOrder(rejectedTask.id, techInternal, new Date("2026-12-30T02:10:00.000Z"));
    await startService(rejectedTask.id, techInternal, new Date("2026-12-30T02:15:00.000Z"));
    await setOrderStatus(rejectedTask.id, "PENDING_REVIEW", {
      updatedAt: new Date("2026-12-30T02:30:00.000Z"),
    });
    await insertEvent({
      workOrderId: rejectedTask.id,
      action: "TECHNICIAN_SUBMIT_REVIEW",
      fromStatus: "IN_SERVICE",
      toStatus: "PENDING_REVIEW",
      actorId: techInternal.id,
      actorName: techInternal.name,
      reason: null,
      createdAt: new Date("2026-12-30T02:30:00.000Z"),
    });
    await setOrderStatus(rejectedTask.id, "IN_SERVICE", {
      reviewNote: "请补充处理说明和完工照片",
      reviewedBy: service.id,
      updatedAt: new Date("2026-12-30T02:40:00.000Z"),
    });
    await insertEvent({
      workOrderId: rejectedTask.id,
      action: "SERVICE_REVIEW_REJECT",
      fromStatus: "PENDING_REVIEW",
      toStatus: "IN_SERVICE",
      actorId: service.id,
      actorName: service.name,
      reason: "请补充处理说明和完工照片",
      createdAt: new Date("2026-12-30T02:40:00.000Z"),
    });

    const pendingReviewTask = await createOrder(admin, base, "待验收任务", new Date("2026-12-30T03:00:00.000Z"));
    await dispatchOrder(pendingReviewTask.id, techInternal, service, new Date("2026-12-30T03:05:00.000Z"));
    await acceptOrder(pendingReviewTask.id, techInternal, new Date("2026-12-30T03:10:00.000Z"));
    await startService(pendingReviewTask.id, techInternal, new Date("2026-12-30T03:15:00.000Z"));
    await setOrderStatus(pendingReviewTask.id, "PENDING_REVIEW", {
      updatedAt: new Date("2026-12-30T03:30:00.000Z"),
    });

    const completedTask = await createOrder(admin, base, "已完成任务", new Date("2026-12-30T04:00:00.000Z"));
    await dispatchOrder(completedTask.id, techInternal, service, new Date("2026-12-30T04:05:00.000Z"));
    await acceptOrder(completedTask.id, techInternal, new Date("2026-12-30T04:10:00.000Z"));
    await startService(completedTask.id, techInternal, new Date("2026-12-30T04:15:00.000Z"));
    await setOrderStatus(completedTask.id, "COMPLETED", {
      completedAt: new Date("2026-12-30T04:30:00.000Z"),
      updatedAt: new Date("2026-12-30T04:30:00.000Z"),
    });

    const reassignedTask = await createOrder(admin, base, "已改派任务", new Date("2026-12-30T05:00:00.000Z"));
    await dispatchOrder(reassignedTask.id, techInternal, service, new Date("2026-12-30T05:05:00.000Z"));
    await acceptOrder(reassignedTask.id, techInternal, new Date("2026-12-30T05:10:00.000Z"));
    await reassignWorkOrder(
      actorPayload(service),
      reassignedTask.id,
      { version: 2, technicianId: techOutsourced.id, reason: "改派给外包维修员" },
      new Date("2026-12-30T05:20:00.000Z"),
    );

    const outsourcedOwnTask = await createOrder(admin, base, "外包本人任务", new Date("2026-12-30T06:00:00.000Z"));
    await dispatchOrder(outsourcedOwnTask.id, techOutsourced, service, new Date("2026-12-30T06:05:00.000Z"));

    const internalBoard = await getMobileTaskBoard(techInternal, "all");
    expect(internalBoard.counts).toEqual({
      active: 5,
      history: 2,
      accept: 1,
      visit: 1,
      service: 1,
      rejected: 1,
      pendingReview: 1,
    });
    expect(internalBoard.currentTasks.map((task) => task.id).sort()).toEqual([
      acceptTask.id,
      pendingReviewTask.id,
      rejectedTask.id,
      serviceTask.id,
      visitTask.id,
    ].sort());
    expect(internalBoard.historyTasks.map((task) => task.id).sort()).toEqual([
      completedTask.id,
      reassignedTask.id,
    ].sort());
    expect(internalBoard.currentTasks.every((task) => task.access === "CURRENT_ASSIGNEE")).toBe(true);
    expect(internalBoard.currentTasks.find((task) => task.id === rejectedTask.id)).toMatchObject({
      isRejected: true,
      rejectReason: "请补充处理说明和完工照片",
      isReadOnly: false,
    });
    expect(internalBoard.historyTasks.find((task) => task.id === reassignedTask.id)).toMatchObject({
      access: "FORMER_ASSIGNEE",
      isReadOnly: true,
      assigneeName: techOutsourced.name,
    });
    expect(internalBoard.historyTasks.find((task) => task.id === completedTask.id)).toMatchObject({
      access: "CURRENT_ASSIGNEE",
      isReadOnly: true,
      isRejected: false,
    });

    const acceptView = await getMobileTaskBoard(techInternal, "accept");
    expect(acceptView.currentTasks.map((task) => task.id)).toEqual([acceptTask.id]);
    const visitView = await getMobileTaskBoard(techInternal, "visit");
    expect(visitView.currentTasks.map((task) => task.id)).toEqual([visitTask.id]);
    const serviceView = await getMobileTaskBoard(techInternal, "service");
    expect(serviceView.currentTasks.map((task) => task.id)).toEqual([serviceTask.id]);
    const rejectedView = await getMobileTaskBoard(techInternal, "rejected");
    expect(rejectedView.currentTasks.map((task) => task.id)).toEqual([rejectedTask.id]);
    expect(rejectedView.currentTasks[0].rejectReason).toBe("请补充处理说明和完工照片");

    await acceptOrder(outsourcedOwnTask.id, techOutsourced, new Date("2026-12-30T06:10:00.000Z"));
    const outsourcedBoard = await getMobileTaskBoard(techOutsourced, "all");
    expect(outsourcedBoard.counts).toMatchObject({
      active: 2,
      history: 0,
      accept: 1,
      visit: 1,
      service: 0,
      rejected: 0,
    });
    expect(outsourcedBoard.currentTasks.map((task) => task.id).sort()).toEqual([
      outsourcedOwnTask.id,
      reassignedTask.id,
    ].sort());
    expect(outsourcedBoard.currentTasks.some((task) => task.id === acceptTask.id)).toBe(false);
    expect(internalBoard.currentTasks.some((task) => task.id === outsourcedOwnTask.id)).toBe(false);
  });

  it("rejects non-technician viewers and returns empty boards for technicians without tasks", async () => {
    const admin = await createActor("ADMIN", { name: "任务越权管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "任务越权客服" });
    const warehouse = await createActor("WAREHOUSE", { name: "任务越权库管" });
    const technician = await createActor("TECHNICIAN", { name: "无任务维修员" });

    await expectApiError(getMobileTaskBoard(admin), 403, "FORBIDDEN");
    await expectApiError(getMobileTaskBoard(service), 403, "FORBIDDEN");
    await expectApiError(getMobileTaskBoard(warehouse), 403, "FORBIDDEN");

    const emptyBoard = await getMobileTaskBoard(technician, "all");
    expect(emptyBoard.counts).toEqual({
      active: 0,
      history: 0,
      accept: 0,
      visit: 0,
      service: 0,
      rejected: 0,
      pendingReview: 0,
    });
    expect(emptyBoard.currentTasks).toEqual([]);
    expect(emptyBoard.historyTasks).toEqual([]);
  });
});

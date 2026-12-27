import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole, UserStatus, WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import {
  getUnreadNotificationCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../../src/modules/notifications/notification-service";
import {
  approveWorkOrderReview,
  rejectWorkOrderReview,
  submitWorkOrderForReview,
} from "../../src/modules/work-orders/acceptance-review-service";
import { dispatchWorkOrder, reassignWorkOrder } from "../../src/modules/work-orders/dispatch-service";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";
import { createPublicRepairOrder } from "../../src/modules/work-orders/public-report-service";
import {
  confirmRepairOrder,
  updateRepairOrderReviewInfo,
} from "../../src/modules/work-orders/review-service";
import { saveServiceRecord } from "../../src/modules/work-orders/service-record-service";
import { createTechnicianWorkOrder } from "../../src/modules/work-orders/technician-create-service";
import {
  acceptWorkOrder,
  startWorkOrderService,
} from "../../src/modules/work-orders/technician-operation-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T39N${randomUUID().slice(0, 8).toUpperCase()}`;
const workOrderIds = new Set<string>();
const actorIds: string[] = [];

type TestActor = PolicyUser & {
  name: string;
  workerType: WorkerType | null;
  status: UserStatus;
};

type NotificationRow = {
  id: string;
  user_id: string;
  title: string;
  content: string;
  work_order_id: string | null;
  part_request_id: string | null;
  read_at: Date | null;
  created_at: Date;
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
    [id, `notification-test-${randomUUID()}`, name, role, workerType, status],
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
    contactPhone: "13800003900",
    storeNameInput: `${prefix}-门店快照`,
    serviceAddress: `${prefix}-地址快照`,
    faultDescription: `${prefix}-任务说明`,
    expectedVisitAt: "2026-12-31T09:30",
    priority: "NORMAL",
    serviceType: "IN_WARRANTY",
    handlingMethod: "ONSITE",
    feeAmount: null,
    ...overrides,
  };
}

function techInput(serialNo: string, overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    orderType: "INSTALLATION",
    serialNo,
    contactName: `${prefix}-维修员联系人`,
    contactPhone: "13900003900",
    storeNameInput: `${prefix}-维修员门店快照`,
    serviceAddress: `${prefix}-维修员地址快照`,
    faultDescription: `${prefix}-维修员任务说明`,
    expectedVisitAt: "2026-12-31T09:30",
    priority: "NORMAL",
    handlingMethod: "ONSITE",
    ...overrides,
  };
}

function publicInput(serialNo: string, overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    contactName: `${prefix}-报修联系人`,
    contactPhone: "13700003900",
    storeName: `${prefix}-客户填写门店`,
    serviceAddress: `${prefix}-客户填写地址`,
    serialNo,
    productSeries: `${prefix}-客户填写系列`,
    faultDescription: `${prefix}-屏幕无法触摸`,
    expectedVisitAt: null,
    ...overrides,
  };
}

async function notificationsForOrder(orderId: string, userIds?: Set<string>): Promise<NotificationRow[]> {
  const result = await db.query<NotificationRow>(
    `SELECT id, user_id, title, content, work_order_id, part_request_id, read_at, created_at
     FROM notifications WHERE work_order_id = $1 ORDER BY created_at ASC, id ASC`,
    [orderId],
  );
  if (!userIds) return result.rows;
  return result.rows.filter((row) => userIds.has(row.user_id));
}

function countByTitle(rows: NotificationRow[]) {
  return rows.reduce<Record<string, number>>((counts, row) => {
    counts[row.title] = (counts[row.title] ?? 0) + 1;
    return counts;
  }, {});
}

async function expectApiError(promise: Promise<unknown>, status: number, code: string) {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    const apiError = error as ApiError;
    expect(apiError.status).toBe(status);
    expect(apiError.code).toBe(code);
    return apiError;
  }
  throw new Error(`Expected ApiError ${status} ${code}`);
}

describe("work order notifications", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await db.connect();
  });

  afterEach(async () => {
    const ids = [...workOrderIds];
    if (ids.length > 0) {
      await db.query("DELETE FROM notifications WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM service_record_write_requests WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM service_record_drafts WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM attachments WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM service_records WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM work_order_events WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM work_orders WHERE id = ANY($1::uuid[])", [ids]);
      workOrderIds.clear();
    }
    if (actorIds.length > 0) {
      await db.query("DELETE FROM notifications WHERE user_id = ANY($1::uuid[])", [actorIds]);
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

  it("writes notifications inside each work order transaction across the full lifecycle", async () => {
    const admin = await createActor("ADMIN", { name: "通知管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "通知客服" });
    const techA = await createActor("TECHNICIAN", { name: "通知维修员甲" });
    const techB = await createActor("TECHNICIAN", { name: "通知维修员乙", workerType: "OUTSOURCED" });
    const warehouse = await createActor("WAREHOUSE", { name: "通知库管" });
    const base = await createBase(admin.id, "MAIN");
    const userSet = new Set([admin.id, service.id, techA.id, techB.id, warehouse.id]);

    const publicOrderInput = publicInput(base.device.serialNo);
    const createdAt = new Date("2026-12-31T01:00:00.000Z");
    const created = await createPublicRepairOrder(publicOrderInput, createdAt);
    workOrderIds.add(created.workOrderId);
    expect(created.created).toBe(true);

    let rows = await notificationsForOrder(created.workOrderId, userSet);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.user_id).sort()).toEqual([admin.id, service.id].sort());
    expect(rows.every((row) => row.title === "新报修待确认"
      && row.content.includes(created.orderNo)
      && row.work_order_id === created.workOrderId
      && row.part_request_id === null
      && row.read_at === null
      && row.created_at.toISOString() === createdAt.toISOString())).toBe(true);

    const replayed = await createPublicRepairOrder(publicOrderInput, new Date("2026-12-31T01:01:00.000Z"));
    expect(replayed).toMatchObject({ workOrderId: created.workOrderId, created: false });
    expect(await notificationsForOrder(created.workOrderId, userSet)).toHaveLength(2);

    await updateRepairOrderReviewInfo(actorPayload(service), created.workOrderId, {
      version: 0,
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
    }, new Date("2026-12-31T01:05:00.000Z"));
    expect(await notificationsForOrder(created.workOrderId, userSet)).toHaveLength(2);

    const confirmedAt = new Date("2026-12-31T01:10:00.000Z");
    await confirmRepairOrder(actorPayload(service), created.workOrderId, { version: 1 }, confirmedAt);
    rows = await notificationsForOrder(created.workOrderId, userSet);
    expect(rows).toHaveLength(4);
    const confirmedRows = rows.filter((row) => row.title === "报修已确认待分派");
    expect(confirmedRows.map((row) => row.user_id).sort()).toEqual([admin.id, service.id].sort());
    expect(confirmedRows.every((row) => row.content.includes(created.orderNo)
      && row.created_at.toISOString() === confirmedAt.toISOString())).toBe(true);
    await expectApiError(
      confirmRepairOrder(actorPayload(service), created.workOrderId, { version: 2 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    expect(await notificationsForOrder(created.workOrderId, userSet)).toHaveLength(4);

    const dispatchedAt = new Date("2026-12-31T01:15:00.000Z");
    await dispatchWorkOrder(actorPayload(service), created.workOrderId, {
      version: 2,
      technicianId: techA.id,
    }, dispatchedAt);
    rows = await notificationsForOrder(created.workOrderId, userSet);
    expect(rows).toHaveLength(5);
    expect(rows[4]).toMatchObject({
      user_id: techA.id,
      title: "新工单待接单",
      created_at: dispatchedAt,
    });
    expect(rows[4].content).toContain(created.orderNo);

    const reassignedAt = new Date("2026-12-31T01:20:00.000Z");
    await reassignWorkOrder(actorPayload(service), created.workOrderId, {
      version: 3,
      technicianId: techB.id,
      reason: "改派通知测试",
    }, reassignedAt);
    rows = await notificationsForOrder(created.workOrderId, userSet);
    expect(rows).toHaveLength(7);
    const reassignedRows = rows.filter((row) => row.created_at.toISOString() === reassignedAt.toISOString());
    expect(reassignedRows).toHaveLength(2);
    expect(reassignedRows).toEqual(expect.arrayContaining([
      expect.objectContaining({
        user_id: techB.id,
        title: "工单已改派给你",
      }),
      expect.objectContaining({
        user_id: techA.id,
        title: "工单已改派",
      }),
    ]));
    const oldAssigneeNotice = reassignedRows.find((row) => row.user_id === techA.id);
    expect(oldAssigneeNotice?.content).toContain(techB.name);

    const acceptedAt = new Date("2026-12-31T01:25:00.000Z");
    await acceptWorkOrder(actorPayload(techB), created.workOrderId, { version: 4 }, acceptedAt);
    rows = await notificationsForOrder(created.workOrderId, userSet);
    expect(rows).toHaveLength(9);
    const acceptedRows = rows.filter((row) => row.title === "维修员已接单");
    expect(acceptedRows.map((row) => row.user_id).sort()).toEqual([admin.id, service.id].sort());
    expect(acceptedRows.every((row) => row.content.includes(created.orderNo)
      && row.content.includes(techB.name)
      && row.created_at.toISOString() === acceptedAt.toISOString())).toBe(true);

    const arrivedAt = new Date("2026-12-31T01:30:00.000Z");
    await startWorkOrderService(actorPayload(techB), created.workOrderId, { version: 5 }, arrivedAt);
    rows = await notificationsForOrder(created.workOrderId, userSet);
    expect(rows).toHaveLength(11);
    const startedRows = rows.filter((row) => row.title === "维修员已到场开始服务");
    expect(startedRows.map((row) => row.user_id).sort()).toEqual([admin.id, service.id].sort());
    expect(startedRows.every((row) => row.content.includes(techB.name))).toBe(true);

    const validRecord = {
      result: "COMPLETED" as const,
      actualFault: "扫码模块无响应",
      solution: "更换扫码模块",
      notes: "更换后测试通过",
    };
    await saveServiceRecord(actorPayload(techB), created.workOrderId, { version: 6, ...validRecord }, new Date("2026-12-31T01:35:00.000Z"));
    expect(await notificationsForOrder(created.workOrderId, userSet)).toHaveLength(11);

    const submittedAt = new Date("2026-12-31T01:40:00.000Z");
    await submitWorkOrderForReview(actorPayload(techB), created.workOrderId, { version: 7 }, submittedAt);
    rows = await notificationsForOrder(created.workOrderId, userSet);
    expect(rows).toHaveLength(13);
    const submittedRows = rows.filter((row) => row.title === "工单待验收");
    expect(submittedRows.map((row) => row.user_id).sort()).toEqual([admin.id, service.id].sort());
    expect(submittedRows.every((row) => row.content.includes(created.orderNo)
      && row.content.includes(techB.name)
      && row.created_at.toISOString() === submittedAt.toISOString())).toBe(true);

    const rejectReason = "现场照片不清晰，请补充处理说明";
    const rejectedAt = new Date("2026-12-31T01:45:00.000Z");
    await rejectWorkOrderReview(actorPayload(service), created.workOrderId, {
      version: 8,
      reason: rejectReason,
    }, rejectedAt);
    rows = await notificationsForOrder(created.workOrderId, userSet);
    expect(rows).toHaveLength(14);
    expect(rows[13]).toMatchObject({
      user_id: techB.id,
      title: "工单验收驳回",
      created_at: rejectedAt,
    });
    expect(rows[13].content).toContain(rejectReason);

    await saveServiceRecord(actorPayload(techB), created.workOrderId, {
      version: 9,
      ...validRecord,
      notes: "已补充处理说明与现场照片",
    }, new Date("2026-12-31T01:50:00.000Z"));
    expect(await notificationsForOrder(created.workOrderId, userSet)).toHaveLength(14);

    await submitWorkOrderForReview(actorPayload(techB), created.workOrderId, { version: 10 }, new Date("2026-12-31T01:55:00.000Z"));
    rows = await notificationsForOrder(created.workOrderId, userSet);
    expect(rows).toHaveLength(16);
    expect(countByTitle(rows)["工单待验收"]).toBe(4);

    const approveNote = "验收通过，现场已复核";
    const completedAt = new Date("2026-12-31T02:00:00.000Z");
    await approveWorkOrderReview(actorPayload(admin), created.workOrderId, {
      version: 11,
      note: approveNote,
    }, completedAt);
    rows = await notificationsForOrder(created.workOrderId, userSet);
    expect(rows).toHaveLength(17);
    expect(rows[16]).toMatchObject({
      user_id: techB.id,
      title: "工单验收通过",
      created_at: completedAt,
    });
    expect(rows[16].content).toContain(approveNote);

    expect(countByTitle(rows)).toEqual({
      新报修待确认: 2,
      报修已确认待分派: 2,
      新工单待接单: 1,
      工单已改派给你: 1,
      工单已改派: 1,
      维修员已接单: 2,
      维修员已到场开始服务: 2,
      工单待验收: 4,
      工单验收驳回: 1,
      工单验收通过: 1,
    });
    expect(rows.some((row) => row.user_id === warehouse.id)).toBe(false);

    await expectApiError(
      approveWorkOrderReview(actorPayload(service), created.workOrderId, { version: 12 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(admin), created.workOrderId, { version: 12, reason: "终态不能驳回" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(techB), created.workOrderId, { version: 12 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    expect(await notificationsForOrder(created.workOrderId, userSet)).toHaveLength(17);
  });

  it("notifies the creator side on manual orders and the technician on self-assigned orders with idempotent replay", async () => {
    const admin = await createActor("ADMIN", { name: "建单通知管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "建单通知客服" });
    const techA = await createActor("TECHNICIAN", { name: "建单通知维修员甲" });
    const techB = await createActor("TECHNICIAN", { name: "建单通知维修员乙" });
    const warehouse = await createActor("WAREHOUSE", { name: "建单通知库管" });
    const base = await createBase(admin.id, "CREATE");
    const userSet = new Set([admin.id, service.id, techA.id, techB.id, warehouse.id]);

    const input = manualInput(base);
    const manual = await createManualWorkOrder(actorPayload(admin), input, new Date("2026-12-31T03:00:00.000Z"));
    workOrderIds.add(manual.id);
    let rows = await notificationsForOrder(manual.id, userSet);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.user_id).sort()).toEqual([admin.id, service.id].sort());
    expect(rows.every((row) => row.title === "新工单待分派"
      && row.content.includes(manual.orderNo)
      && row.content.includes(input.storeNameInput))).toBe(true);

    const replayManual = await createManualWorkOrder(actorPayload(admin), input, new Date("2026-12-31T03:01:00.000Z"));
    expect(replayManual.id).toBe(manual.id);
    expect(await notificationsForOrder(manual.id, userSet)).toHaveLength(2);

    const selfInput = techInput(base.device.serialNo);
    const selfOrder = await createTechnicianWorkOrder(actorPayload(techA), selfInput, new Date("2026-12-31T03:05:00.000Z"));
    workOrderIds.add(selfOrder.id);
    rows = await notificationsForOrder(selfOrder.id, userSet);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      user_id: techA.id,
      title: "新工单已指派给你",
      work_order_id: selfOrder.id,
      read_at: null,
    });
    expect(rows[0].content).toContain(selfOrder.orderNo);
    expect(rows[0].content).toContain("安装工单");

    const replaySelf = await createTechnicianWorkOrder(actorPayload(techA), selfInput, new Date("2026-12-31T03:06:00.000Z"));
    expect(replaySelf.id).toBe(selfOrder.id);
    expect(await notificationsForOrder(selfOrder.id, userSet)).toHaveLength(1);
  });

  it("isolates notification reads per user and supports unread filtering and pagination", async () => {
    const admin = await createActor("ADMIN", { name: "通知列表管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "通知列表客服" });
    const tech = await createActor("TECHNICIAN", { name: "通知列表维修员" });
    const base = await createBase(admin.id, "READ");

    const publicResult = await createPublicRepairOrder(
      publicInput(`${prefix}-UNMATCHED${randomUUID().slice(0, 4)}`),
      new Date("2026-12-31T04:00:00.000Z"),
    );
    workOrderIds.add(publicResult.workOrderId);
    const manualOne = await createManualWorkOrder(actorPayload(admin), manualInput(base), new Date("2026-12-31T05:00:00.000Z"));
    workOrderIds.add(manualOne.id);
    const manualTwo = await createManualWorkOrder(actorPayload(service), manualInput(base), new Date("2026-12-31T06:00:00.000Z"));
    workOrderIds.add(manualTwo.id);

    const adminAll = await listNotifications(admin, {});
    expect(adminAll).toMatchObject({ total: 3, unreadCount: 3, page: 1, pageSize: 20 });
    expect(adminAll.notifications).toHaveLength(3);
    expect(adminAll.notifications.every((item) => item.readAt === null && item.partRequestId === null)).toBe(true);
    expect(adminAll.notifications.map((item) => item.title)).toEqual([
      "新工单待分派",
      "新工单待分派",
      "新报修待确认",
    ]);
    expect(adminAll.notifications[0].workOrderNo).toBe(manualTwo.orderNo);

    const pageOne = await listNotifications(admin, { page: 1, pageSize: 2 });
    const pageTwo = await listNotifications(admin, { page: 2, pageSize: 2 });
    expect(pageOne).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(pageOne.notifications).toHaveLength(2);
    expect(pageTwo).toMatchObject({ total: 3, page: 2, pageSize: 2 });
    expect(pageTwo.notifications).toHaveLength(1);
    expect(pageTwo.notifications[0].title).toBe("新报修待确认");

    const target = adminAll.notifications[0];
    const readAt = new Date("2026-12-31T07:00:00.000Z");
    const marked = await markNotificationRead(admin, target.id, readAt);
    expect(marked.unreadCount).toBe(2);
    expect(marked.notification).toMatchObject({
      id: target.id,
      title: target.title,
      workOrderId: target.workOrderId,
      workOrderNo: target.workOrderNo,
      readAt: readAt.toISOString(),
    });

    const markedAgain = await markNotificationRead(admin, target.id, new Date("2026-12-31T08:00:00.000Z"));
    expect(markedAgain.notification.readAt).toBe(readAt.toISOString());
    expect(markedAgain.unreadCount).toBe(2);

    await expectApiError(markNotificationRead(service, target.id, readAt), 404, "NOTIFICATION_NOT_FOUND");
    await expectApiError(
      markNotificationRead(admin, randomUUID(), readAt),
      404,
      "NOTIFICATION_NOT_FOUND",
    );
    await expect(markNotificationRead(admin, "not-a-uuid", readAt)).rejects.toThrow();

    const adminUnread = await listNotifications(admin, { unreadOnly: true });
    expect(adminUnread).toMatchObject({ total: 2, unreadCount: 2 });
    expect(adminUnread.notifications.every((item) => item.readAt === null)).toBe(true);

    const serviceAll = await listNotifications(service, {});
    expect(serviceAll).toMatchObject({ total: 3, unreadCount: 3 });
    expect(serviceAll.notifications).toHaveLength(3);
    expect(await getUnreadNotificationCount(service.id)).toBe(3);
    expect(await getUnreadNotificationCount(tech.id)).toBe(0);

    const readAllAt = new Date("2026-12-31T09:00:00.000Z");
    const readAll = await markAllNotificationsRead(admin, readAllAt);
    expect(readAll).toEqual({ updated: 2, unreadCount: 0 });
    expect(await getUnreadNotificationCount(admin.id)).toBe(0);
    const adminUnreadAfter = await listNotifications(admin, { unreadOnly: true });
    expect(adminUnreadAfter).toMatchObject({ total: 0, unreadCount: 0 });
    expect(adminUnreadAfter.notifications).toEqual([]);
    const adminAllAfter = await listNotifications(admin, {});
    expect(adminAllAfter.notifications.every((item) => item.readAt !== null)).toBe(true);

    const serviceUnreadAfter = await listNotifications(service, { unreadOnly: true });
    expect(serviceUnreadAfter).toMatchObject({ total: 3, unreadCount: 3 });
  });

  it("keeps review outcome notifications consistent under concurrent approve and reject", async () => {
    const admin = await createActor("ADMIN", { name: "并发通知管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "并发通知客服" });
    const tech = await createActor("TECHNICIAN", { name: "并发通知维修员" });
    const base = await createBase(admin.id, "CONCURRENT");
    const userSet = new Set([admin.id, service.id, tech.id]);

    const order = await createManualWorkOrder(actorPayload(admin), manualInput(base), new Date("2026-12-31T10:00:00.000Z"));
    workOrderIds.add(order.id);
    await dispatchWorkOrder(actorPayload(service), order.id, { version: 0, technicianId: tech.id }, new Date("2026-12-31T10:05:00.000Z"));
    await acceptWorkOrder(actorPayload(tech), order.id, { version: 1 }, new Date("2026-12-31T10:10:00.000Z"));
    await startWorkOrderService(actorPayload(tech), order.id, { version: 2 }, new Date("2026-12-31T10:15:00.000Z"));
    await saveServiceRecord(actorPayload(tech), order.id, {
      version: 3,
      result: "COMPLETED",
      actualFault: "并发测试故障",
      solution: "并发测试方案",
      notes: "并发测试备注",
    }, new Date("2026-12-31T10:20:00.000Z"));
    await submitWorkOrderForReview(actorPayload(tech), order.id, { version: 4 }, new Date("2026-12-31T10:25:00.000Z"));

    const before = await notificationsForOrder(order.id, userSet);
    expect(before).toHaveLength(9);
    const techBefore = before.filter((row) => row.user_id === tech.id);
    expect(techBefore).toHaveLength(1);
    expect(techBefore[0].title).toBe("新工单待接单");

    const [approveOutcome, rejectOutcome] = await Promise.allSettled([
      approveWorkOrderReview(actorPayload(service), order.id, {
        version: 5,
        note: "并发通过备注",
      }, new Date("2026-12-31T11:00:00.000Z")),
      rejectWorkOrderReview(actorPayload(admin), order.id, {
        version: 5,
        reason: "并发驳回原因",
      }, new Date("2026-12-31T11:00:01.000Z")),
    ]);
    const outcomes = [approveOutcome, rejectOutcome];
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const failed = outcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(ApiError);
    expect(failed.reason).toMatchObject({ status: 409, code: "INVALID_WORK_ORDER_STATE" });

    const orderRow = await db.query<{ status: string }>(
      "SELECT status FROM work_orders WHERE id = $1",
      [order.id],
    );
    const after = await notificationsForOrder(order.id, userSet);
    expect(after).toHaveLength(before.length + 1);
    const outcomeRows = after.filter((row) => row.user_id === tech.id
      && (row.title === "工单验收通过" || row.title === "工单验收驳回"));
    expect(outcomeRows).toHaveLength(1);
    if (orderRow.rows[0].status === "COMPLETED") {
      expect(outcomeRows[0].title).toBe("工单验收通过");
      expect(outcomeRows[0].content).toContain("并发通过备注");
    } else {
      expect(orderRow.rows[0].status).toBe("IN_SERVICE");
      expect(outcomeRows[0].title).toBe("工单验收驳回");
      expect(outcomeRows[0].content).toContain("并发驳回原因");
    }
  });
});

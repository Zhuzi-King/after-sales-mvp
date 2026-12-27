import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole, UserStatus, WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import { getWorkOrderReport } from "../../src/modules/reports/work-order-report-service";
import {
  approveWorkOrderReview,
  rejectWorkOrderReview,
  submitWorkOrderForReview,
} from "../../src/modules/work-orders/acceptance-review-service";
import { dispatchWorkOrder, reassignWorkOrder } from "../../src/modules/work-orders/dispatch-service";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";
import { getMobileTaskBoard } from "../../src/modules/work-orders/mobile-task-service";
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
const prefix = `T310${randomUUID().slice(0, 8).toUpperCase()}`;
const workOrderIds = new Set<string>();
const actorIds: string[] = [];

type TestActor = PolicyUser & {
  name: string;
  workerType: WorkerType | null;
  status: UserStatus;
};

type Base = {
  customer: { id: string };
  store: { id: string };
  device: { id: string; serialNo: string };
};

async function createActor(
  role: UserRole,
  options: { name?: string; workerType?: WorkerType } = {},
): Promise<TestActor> {
  const id = randomUUID();
  const name = options.name ?? `${prefix}-${role}`;
  const workerType = role === "TECHNICIAN" ? (options.workerType ?? "INTERNAL") : null;
  await db.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, created_at, updated_at)
     VALUES ($1, $2, 'test-hash', $3, $4::"UserRole", $5, 'ACTIVE'::"UserStatus", 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
    [id, `stage3-e2e-${randomUUID()}`, name, role, workerType],
  );
  actorIds.push(id);
  return { id, name, role, workerType, status: "ACTIVE" };
}

async function createBase(actorId: string, suffix: string): Promise<Base> {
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
  base: Base,
  overrides: Record<string, unknown> = {},
) {
  return {
    idempotencyKey: randomUUID(),
    orderType: "REPAIR",
    customerId: base.customer.id,
    storeId: base.store.id,
    deviceId: base.device.id,
    contactName: `${prefix}-联系人`,
    contactPhone: "13800003010",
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

function techSelfInput(serialNo: string) {
  return {
    idempotencyKey: randomUUID(),
    orderType: "INSTALLATION",
    serialNo,
    contactName: `${prefix}-安装联系人`,
    contactPhone: "13900003010",
    storeNameInput: `${prefix}-安装门店快照`,
    serviceAddress: `${prefix}-安装地址快照`,
    faultDescription: `${prefix}-新收银机安装任务`,
    expectedVisitAt: "2026-12-31T10:00",
    priority: "NORMAL",
    handlingMethod: "ONSITE",
  };
}

function publicInput(serialNo: string) {
  return {
    idempotencyKey: randomUUID(),
    contactName: `${prefix}-报修联系人`,
    contactPhone: "13700003010",
    storeName: `${prefix}-报修门店`,
    serviceAddress: `${prefix}-报修地址`,
    serialNo,
    productSeries: `${prefix}-客户填写系列`,
    faultDescription: `${prefix}-扫码后屏幕不亮`,
    expectedVisitAt: null,
  };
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

async function notificationsForOrder(orderId: string, userIds: Set<string>) {
  const result = await db.query<{
    user_id: string;
    title: string;
    content: string;
    work_order_id: string | null;
    created_at: Date;
  }>(
    `SELECT user_id, title, content, work_order_id, created_at
     FROM notifications WHERE work_order_id = $1 ORDER BY created_at ASC, id ASC`,
    [orderId],
  );
  return result.rows.filter((row) => userIds.has(row.user_id));
}

async function reviewEventRows(orderId: string) {
  const result = await db.query<{ action: string; actor_id: string | null; reason: string | null }>(
    `SELECT action, actor_id, reason FROM work_order_events
     WHERE work_order_id = $1 AND action IN ('SERVICE_REVIEW_APPROVE', 'SERVICE_REVIEW_REJECT')`,
    [orderId],
  );
  return result.rows;
}

describe("stage 3 end-to-end work order regression", () => {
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

  it("runs a customer QR repair from confirmation through reassignment, rejection and completion", async () => {
    const admin = await createActor("ADMIN", { name: "闭环管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "闭环客服" });
    const techInternal = await createActor("TECHNICIAN", { name: "闭环内部维修员", workerType: "INTERNAL" });
    const techOutsourced = await createActor("TECHNICIAN", { name: "闭环外包维修员", workerType: "OUTSOURCED" });
    const warehouse = await createActor("WAREHOUSE", { name: "闭环库管" });
    const base = await createBase(admin.id, "QR");
    const userSet = new Set([admin.id, service.id, techInternal.id, techOutsourced.id, warehouse.id]);

    const created = await createPublicRepairOrder(
      publicInput(base.device.serialNo),
      new Date("2026-12-31T01:00:00.000Z"),
    );
    workOrderIds.add(created.workOrderId);
    await updateRepairOrderReviewInfo(actorPayload(service), created.workOrderId, {
      version: 0,
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
    }, new Date("2026-12-31T01:05:00.000Z"));
    await confirmRepairOrder(actorPayload(service), created.workOrderId, { version: 1 }, new Date("2026-12-31T01:10:00.000Z"));
    const dispatched = await dispatchWorkOrder(actorPayload(service), created.workOrderId, {
      version: 2,
      technicianId: techInternal.id,
      reason: "首派内部维修员",
    }, new Date("2026-12-31T01:15:00.000Z"));
    expect(dispatched).toMatchObject({ status: "PENDING_ACCEPT", version: 3, assigneeId: techInternal.id });

    await expectApiError(
      acceptWorkOrder(actorPayload(techOutsourced), created.workOrderId, { version: 3 }),
      403,
      "WORK_ORDER_OUT_OF_SCOPE",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(service), created.workOrderId, { version: 3 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(warehouse), created.workOrderId, { version: 3 }),
      403,
      "FORBIDDEN",
    );
    const internalAcceptView = await getMobileTaskBoard(techInternal, "accept");
    expect(internalAcceptView.currentTasks.some((task) => task.id === created.workOrderId)).toBe(true);

    await acceptWorkOrder(actorPayload(techInternal), created.workOrderId, { version: 3 }, new Date("2026-12-31T01:20:00.000Z"));
    const internalVisitView = await getMobileTaskBoard(techInternal, "visit");
    expect(internalVisitView.currentTasks.some((task) => task.id === created.workOrderId)).toBe(true);

    const reassigned = await reassignWorkOrder(actorPayload(service), created.workOrderId, {
      version: 4,
      technicianId: techOutsourced.id,
      reason: "改派给外包维修员",
    }, new Date("2026-12-31T01:25:00.000Z"));
    expect(reassigned).toMatchObject({
      status: "PENDING_ACCEPT",
      version: 5,
      assigneeId: techOutsourced.id,
      acceptedAt: null,
      arrivedAt: null,
    });

    const formerBoard = await getMobileTaskBoard(techInternal, "all");
    expect(formerBoard.currentTasks.some((task) => task.id === created.workOrderId)).toBe(false);
    expect(formerBoard.historyTasks).toContainEqual(expect.objectContaining({
      id: created.workOrderId,
      access: "FORMER_ASSIGNEE",
      isReadOnly: true,
      assigneeName: techOutsourced.name,
    }));
    const newTechAcceptView = await getMobileTaskBoard(techOutsourced, "accept");
    expect(newTechAcceptView.currentTasks.some((task) => task.id === created.workOrderId)).toBe(true);
    await expectApiError(
      acceptWorkOrder(actorPayload(techInternal), created.workOrderId, { version: 5 }),
      403,
      "WORK_ORDER_READ_ONLY",
    );
    await expectApiError(
      startWorkOrderService(actorPayload(techInternal), created.workOrderId, { version: 5 }),
      403,
      "WORK_ORDER_READ_ONLY",
    );

    await acceptWorkOrder(actorPayload(techOutsourced), created.workOrderId, { version: 5 }, new Date("2026-12-31T01:30:00.000Z"));
    await expectApiError(
      acceptWorkOrder(actorPayload(techOutsourced), created.workOrderId, { version: 6 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await startWorkOrderService(actorPayload(techOutsourced), created.workOrderId, { version: 6 }, new Date("2026-12-31T01:35:00.000Z"));
    const serviceView = await getMobileTaskBoard(techOutsourced, "service");
    expect(serviceView.currentTasks.some((task) => task.id === created.workOrderId)).toBe(true);

    await expectApiError(
      submitWorkOrderForReview(actorPayload(techOutsourced), created.workOrderId, { version: 7 }),
      409,
      "SERVICE_RECORD_REQUIRED",
    );
    const validRepair = {
      result: "COMPLETED" as const,
      actualFault: "扫码模块无响应",
      solution: "更换扫码模块并重新校准",
      notes: "更换后测试通过",
    };
    await saveServiceRecord(actorPayload(techOutsourced), created.workOrderId, {
      version: 7,
      ...validRepair,
    }, new Date("2026-12-31T01:40:00.000Z"));
    await submitWorkOrderForReview(actorPayload(techOutsourced), created.workOrderId, { version: 8 }, new Date("2026-12-31T01:45:00.000Z"));
    const pendingBoard = await getMobileTaskBoard(techOutsourced, "all");
    expect(pendingBoard.currentTasks).toContainEqual(expect.objectContaining({
      id: created.workOrderId,
      status: "PENDING_REVIEW",
    }));
    expect(pendingBoard.counts.pendingReview).toBe(1);
    await expectApiError(
      saveServiceRecord(actorPayload(techOutsourced), created.workOrderId, { version: 9, ...validRepair }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(techOutsourced), created.workOrderId, { version: 9 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      approveWorkOrderReview(actorPayload(techOutsourced), created.workOrderId, { version: 9 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(warehouse), created.workOrderId, { version: 9, reason: "库管越权驳回" }),
      403,
      "FORBIDDEN",
    );

    const rejectReason = "现场照片不清晰，请补充处理说明";
    await rejectWorkOrderReview(actorPayload(service), created.workOrderId, {
      version: 9,
      reason: rejectReason,
    }, new Date("2026-12-31T01:50:00.000Z"));
    const rejectedBoard = await getMobileTaskBoard(techOutsourced, "rejected");
    expect(rejectedBoard.currentTasks).toContainEqual(expect.objectContaining({
      id: created.workOrderId,
      isRejected: true,
      rejectReason,
    }));
    await saveServiceRecord(actorPayload(techOutsourced), created.workOrderId, {
      version: 10,
      ...validRepair,
      notes: "已补充现场照片与处理说明",
    }, new Date("2026-12-31T01:55:00.000Z"));
    await submitWorkOrderForReview(actorPayload(techOutsourced), created.workOrderId, { version: 11 }, new Date("2026-12-31T02:00:00.000Z"));
    const approveNote = "验收通过，现场已复核";
    const completed = await approveWorkOrderReview(actorPayload(admin), created.workOrderId, {
      version: 12,
      note: approveNote,
    }, new Date("2026-12-31T02:05:00.000Z"));
    expect(completed).toMatchObject({
      status: "COMPLETED",
      version: 13,
      source: "CUSTOMER_QR",
      orderType: "REPAIR",
      assigneeId: techOutsourced.id,
      reviewNote: approveNote,
      completedAt: "2026-12-31T02:05:00.000Z",
      serviceRecord: {
        ...validRepair,
        notes: "已补充现场照片与处理说明",
        submittedAt: "2026-12-31T02:00:00.000Z",
      },
    });

    const historyBoard = await getMobileTaskBoard(techOutsourced, "all");
    expect(historyBoard.currentTasks.some((task) => task.id === created.workOrderId)).toBe(false);
    expect(historyBoard.historyTasks).toContainEqual(expect.objectContaining({
      id: created.workOrderId,
      status: "COMPLETED",
      isReadOnly: true,
    }));

    expect(completed.events.map((event) => event.action)).toEqual([
      "CUSTOMER_SUBMIT",
      "SERVICE_UPDATE_INFO",
      "SERVICE_CONFIRM",
      "SERVICE_DISPATCH",
      "TECHNICIAN_ACCEPT",
      "SERVICE_REASSIGN",
      "TECHNICIAN_ACCEPT",
      "TECHNICIAN_START_SERVICE",
      "TECHNICIAN_SUBMIT_REVIEW",
      "SERVICE_REVIEW_REJECT",
      "TECHNICIAN_SUBMIT_REVIEW",
      "SERVICE_REVIEW_APPROVE",
    ]);
    expect(completed.events[5]).toMatchObject({
      action: "SERVICE_REASSIGN",
      fromAssigneeId: techInternal.id,
      toAssigneeId: techOutsourced.id,
      reason: "改派给外包维修员",
    });
    expect(completed.events[9]).toMatchObject({
      action: "SERVICE_REVIEW_REJECT",
      actorId: service.id,
      reason: rejectReason,
    });
    expect(completed.events[11]).toMatchObject({
      action: "SERVICE_REVIEW_APPROVE",
      actorId: admin.id,
      reason: approveNote,
    });

    await expectApiError(
      approveWorkOrderReview(actorPayload(service), created.workOrderId, { version: 13 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(admin), created.workOrderId, { version: 13, reason: "终态不能驳回" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(techOutsourced), created.workOrderId, { version: 13 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );

    const notifications = await notificationsForOrder(created.workOrderId, userSet);
    expect(notifications).toHaveLength(19);
    expect(notifications.some((row) => row.user_id === warehouse.id)).toBe(false);
    expect(notifications.filter((row) => row.title === "工单验收通过")).toEqual([
      expect.objectContaining({ user_id: techOutsourced.id }),
    ]);
    expect(notifications.filter((row) => row.title === "工单验收驳回")).toEqual([
      expect.objectContaining({ user_id: techOutsourced.id }),
    ]);

    const report = await getWorkOrderReport(admin, {}, new Date("2026-12-31T03:00:00.000Z"));
    expect(report).toMatchObject({ total: 1 });
    expect(report.byStatus.find((row) => row.status === "COMPLETED")?.count).toBe(1);
    expect(report.bySource.find((row) => row.source === "CUSTOMER_QR")?.count).toBe(1);
    expect(report.byAssignee).toEqual([
      expect.objectContaining({ assigneeId: techOutsourced.id, count: 1 }),
    ]);
    expect(report.byStore).toEqual([
      expect.objectContaining({ storeId: base.store.id, count: 1 }),
    ]);
    const serviceReport = await getWorkOrderReport(service, {});
    expect(serviceReport.total).toBe(1);
    await expectApiError(getWorkOrderReport(techInternal, {}), 403, "FORBIDDEN");
    await expectApiError(getWorkOrderReport(warehouse, {}), 403, "FORBIDDEN");
  });

  it("runs a manual inspection through differentiated service records and approval", async () => {
    const admin = await createActor("ADMIN", { name: "巡检管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "巡检客服" });
    const tech = await createActor("TECHNICIAN", { name: "巡检维修员", workerType: "INTERNAL" });
    const otherTech = await createActor("TECHNICIAN", { name: "巡检其他维修员" });
    const warehouse = await createActor("WAREHOUSE", { name: "巡检库管" });
    const base = await createBase(admin.id, "INSPECTION");
    const userSet = new Set([admin.id, service.id, tech.id, otherTech.id, warehouse.id]);

    const input = manualInput(base, {
      orderType: "INSPECTION",
      serviceType: null,
      handlingMethod: null,
      feeAmount: null,
    });
    await expectApiError(createManualWorkOrder(actorPayload(warehouse), input), 403, "FORBIDDEN");
    await expectApiError(createManualWorkOrder(actorPayload(tech), input), 403, "FORBIDDEN");
    const created = await createManualWorkOrder(actorPayload(admin), input, new Date("2026-12-31T04:00:00.000Z"));
    workOrderIds.add(created.id);
    expect(created).toMatchObject({
      orderType: "INSPECTION",
      source: "SERVICE_MANUAL",
      status: "PENDING_DISPATCH",
      version: 0,
    });

    await expectApiError(
      acceptWorkOrder(actorPayload(tech), created.id, { version: 0 }),
      403,
      "WORK_ORDER_OUT_OF_SCOPE",
    );
    await dispatchWorkOrder(actorPayload(service), created.id, {
      version: 0,
      technicianId: tech.id,
    }, new Date("2026-12-31T04:05:00.000Z"));
    await expectApiError(
      acceptWorkOrder(actorPayload(otherTech), created.id, { version: 1 }),
      403,
      "WORK_ORDER_OUT_OF_SCOPE",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(admin), created.id, { version: 1 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(warehouse), created.id, { version: 1 }),
      403,
      "FORBIDDEN",
    );

    await acceptWorkOrder(actorPayload(tech), created.id, { version: 1 }, new Date("2026-12-31T04:10:00.000Z"));
    await startWorkOrderService(actorPayload(tech), created.id, { version: 2 }, new Date("2026-12-31T04:15:00.000Z"));

    await expectApiError(
      saveServiceRecord(actorPayload(tech), created.id, {
        version: 3,
        result: "COMPLETED",
        actualFault: "巡检不应填写实际故障",
        notes: "巡检完成",
      }),
      400,
      "SERVICE_RECORD_INVALID",
    );
    await expectApiError(
      saveServiceRecord(actorPayload(tech), created.id, {
        version: 3,
        result: "COMPLETED",
        notes: null,
      }),
      400,
      "SERVICE_RECORD_INVALID",
    );
    const saved = await saveServiceRecord(actorPayload(tech), created.id, {
      version: 3,
      result: "COMPLETED",
      actualFault: null,
      solution: null,
      notes: " 巡检项目全部正常 ",
    }, new Date("2026-12-31T04:20:00.000Z"));
    expect(saved).toMatchObject({
      status: "IN_SERVICE",
      version: 4,
      serviceRecord: {
        result: "COMPLETED",
        actualFault: null,
        solution: null,
        notes: "巡检项目全部正常",
        submittedAt: null,
      },
    });
    await submitWorkOrderForReview(actorPayload(tech), created.id, { version: 4 }, new Date("2026-12-31T04:25:00.000Z"));

    await expectApiError(
      approveWorkOrderReview(actorPayload(tech), created.id, { version: 5 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(warehouse), created.id, { version: 5, reason: "库管越权驳回" }),
      403,
      "FORBIDDEN",
    );
    const completed = await approveWorkOrderReview(actorPayload(service), created.id, {
      version: 5,
      note: "巡检验收通过",
    }, new Date("2026-12-31T04:30:00.000Z"));
    expect(completed).toMatchObject({
      orderType: "INSPECTION",
      source: "SERVICE_MANUAL",
      status: "COMPLETED",
      version: 6,
      reviewNote: "巡检验收通过",
      reviewer: { id: service.id },
      serviceRecord: { notes: "巡检项目全部正常", submittedAt: "2026-12-31T04:25:00.000Z" },
    });
    await expectApiError(
      approveWorkOrderReview(actorPayload(service), created.id, { version: 6 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(tech), created.id, { version: 6 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );

    const notifications = await notificationsForOrder(created.id, userSet);
    expect(notifications).toHaveLength(10);
    expect(notifications.filter((row) => row.title === "工单验收通过")).toEqual([
      expect.objectContaining({ user_id: tech.id }),
    ]);

    const report = await getWorkOrderReport(admin, {}, new Date("2026-12-31T05:00:00.000Z"));
    expect(report).toMatchObject({ total: 1 });
    expect(report.byStatus.find((row) => row.status === "COMPLETED")?.count).toBe(1);
    expect(report.bySource.find((row) => row.source === "SERVICE_MANUAL")?.count).toBe(1);
    expect(report.byAssignee).toEqual([
      expect.objectContaining({ assigneeId: tech.id, count: 1 }),
    ]);
    expect(report.byStore).toEqual([
      expect.objectContaining({ storeId: base.store.id, count: 1 }),
    ]);
  });

  it("runs a technician self-created installation from auto-assignment through completion", async () => {
    const admin = await createActor("ADMIN", { name: "安装管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "安装客服" });
    const tech = await createActor("TECHNICIAN", { name: "安装维修员", workerType: "INTERNAL" });
    const otherTech = await createActor("TECHNICIAN", { name: "安装其他维修员" });
    const warehouse = await createActor("WAREHOUSE", { name: "安装库管" });
    const base = await createBase(admin.id, "INSTALL");
    const userSet = new Set([admin.id, service.id, tech.id, otherTech.id, warehouse.id]);

    const created = await createTechnicianWorkOrder(
      actorPayload(tech),
      techSelfInput(base.device.serialNo),
      new Date("2026-12-31T06:00:00.000Z"),
    );
    workOrderIds.add(created.id);
    expect(created).toMatchObject({
      orderType: "INSTALLATION",
      source: "TECHNICIAN_MANUAL",
      status: "PENDING_ACCEPT",
      version: 0,
      assigneeId: tech.id,
      dispatchedBy: tech.id,
    });
    expect(created.duplicateHint.suspected).toBe(false);

    await expectApiError(
      acceptWorkOrder(actorPayload(otherTech), created.id, { version: 0 }),
      403,
      "WORK_ORDER_OUT_OF_SCOPE",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(admin), created.id, { version: 0 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      acceptWorkOrder(actorPayload(warehouse), created.id, { version: 0 }),
      403,
      "FORBIDDEN",
    );
    const acceptBoard = await getMobileTaskBoard(tech, "accept");
    expect(acceptBoard.currentTasks.some((task) => task.id === created.id)).toBe(true);

    await acceptWorkOrder(actorPayload(tech), created.id, { version: 0 }, new Date("2026-12-31T06:05:00.000Z"));
    await startWorkOrderService(actorPayload(tech), created.id, { version: 1 }, new Date("2026-12-31T06:10:00.000Z"));
    await expectApiError(
      saveServiceRecord(actorPayload(tech), created.id, {
        version: 2,
        result: "COMPLETED",
        notes: " ",
      }),
      400,
      "SERVICE_RECORD_INVALID",
    );
    await saveServiceRecord(actorPayload(tech), created.id, {
      version: 2,
      result: "COMPLETED",
      actualFault: null,
      solution: null,
      notes: "设备安装完成并完成开机验收",
    }, new Date("2026-12-31T06:15:00.000Z"));
    await submitWorkOrderForReview(actorPayload(tech), created.id, { version: 3 }, new Date("2026-12-31T06:20:00.000Z"));
    const completed = await approveWorkOrderReview(actorPayload(admin), created.id, {
      version: 4,
      note: "安装验收通过",
    }, new Date("2026-12-31T06:25:00.000Z"));
    expect(completed).toMatchObject({
      orderType: "INSTALLATION",
      source: "TECHNICIAN_MANUAL",
      status: "COMPLETED",
      version: 5,
      assigneeId: tech.id,
      serviceRecord: { notes: "设备安装完成并完成开机验收" },
    });
    expect(completed.events.map((event) => event.action)).toEqual([
      "TECHNICIAN_CREATE_SELF_ASSIGNED",
      "TECHNICIAN_ACCEPT",
      "TECHNICIAN_START_SERVICE",
      "TECHNICIAN_SUBMIT_REVIEW",
      "SERVICE_REVIEW_APPROVE",
    ]);
    expect(completed.events[0]).toMatchObject({
      toAssigneeId: tech.id,
      actorId: tech.id,
      reason: "本人（自动）",
    });

    const historyBoard = await getMobileTaskBoard(tech, "all");
    expect(historyBoard.currentTasks.some((task) => task.id === created.id)).toBe(false);
    expect(historyBoard.historyTasks).toContainEqual(expect.objectContaining({
      id: created.id,
      status: "COMPLETED",
      isReadOnly: true,
    }));
    await expectApiError(
      saveServiceRecord(actorPayload(tech), created.id, {
        version: 5,
        result: "COMPLETED",
        notes: "终态不可编辑",
      }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(service), created.id, { version: 5, reason: "终态不可驳回" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );

    const notifications = await notificationsForOrder(created.id, userSet);
    expect(notifications).toHaveLength(8);
    expect(notifications[0]).toMatchObject({
      user_id: tech.id,
      title: "新工单已指派给你",
    });
    expect(notifications[0].content).toContain("安装工单");
    expect(notifications.filter((row) => row.title === "工单验收通过")).toEqual([
      expect.objectContaining({ user_id: tech.id }),
    ]);

    const report = await getWorkOrderReport(admin, {}, new Date("2026-12-31T07:00:00.000Z"));
    expect(report).toMatchObject({ total: 1 });
    expect(report.byStatus.find((row) => row.status === "COMPLETED")?.count).toBe(1);
    expect(report.bySource.find((row) => row.source === "TECHNICIAN_MANUAL")?.count).toBe(1);
    expect(report.byAssignee).toEqual([
      expect.objectContaining({ assigneeId: tech.id, count: 1 }),
    ]);
    expect(report.byStore).toEqual([
      expect.objectContaining({ storeId: base.store.id, count: 1 }),
    ]);
  });

  it("serializes concurrent approve and reject and keeps events, notifications and mobile state consistent", async () => {
    const admin = await createActor("ADMIN", { name: "并发回归管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "并发回归客服" });
    const tech = await createActor("TECHNICIAN", { name: "并发回归维修员" });
    const base = await createBase(admin.id, "CONCURRENT");
    const userSet = new Set([admin.id, service.id, tech.id]);

    const order = await createManualWorkOrder(
      actorPayload(admin),
      manualInput(base),
      new Date("2026-12-31T08:00:00.000Z"),
    );
    workOrderIds.add(order.id);
    await dispatchWorkOrder(actorPayload(service), order.id, {
      version: 0,
      technicianId: tech.id,
    }, new Date("2026-12-31T08:05:00.000Z"));
    await acceptWorkOrder(actorPayload(tech), order.id, { version: 1 }, new Date("2026-12-31T08:10:00.000Z"));
    await startWorkOrderService(actorPayload(tech), order.id, { version: 2 }, new Date("2026-12-31T08:15:00.000Z"));
    await saveServiceRecord(actorPayload(tech), order.id, {
      version: 3,
      result: "COMPLETED",
      actualFault: "并发测试故障",
      solution: "并发测试方案",
      notes: "并发测试备注",
    }, new Date("2026-12-31T08:20:00.000Z"));
    await submitWorkOrderForReview(actorPayload(tech), order.id, { version: 4 }, new Date("2026-12-31T08:25:00.000Z"));

    const [approveOutcome, rejectOutcome] = await Promise.allSettled([
      approveWorkOrderReview(actorPayload(service), order.id, {
        version: 5,
        note: "并发验收通过备注",
      }, new Date("2026-12-31T09:00:00.000Z")),
      rejectWorkOrderReview(actorPayload(admin), order.id, {
        version: 5,
        reason: "并发验收驳回原因",
      }, new Date("2026-12-31T09:00:01.000Z")),
    ]);
    const outcomes = [approveOutcome, rejectOutcome];
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const failed = outcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(ApiError);
    expect(failed.reason).toMatchObject({ status: 409, code: "INVALID_WORK_ORDER_STATE" });

    const rowResult = await db.query<{
      status: string;
      version: number;
      reviewed_by: string | null;
      review_note: string | null;
      completed_at: Date | null;
    }>(
      "SELECT status, version, reviewed_by, review_note, completed_at FROM work_orders WHERE id = $1",
      [order.id],
    );
    const row = rowResult.rows[0];
    expect(row.version).toBe(6);
    const events = await reviewEventRows(order.id);
    expect(events).toHaveLength(1);
    const notifications = await notificationsForOrder(order.id, userSet);
    const outcomeNotifications = notifications.filter((item) => (
      item.title === "工单验收通过" || item.title === "工单验收驳回"
    ));
    expect(outcomeNotifications).toHaveLength(1);
    expect(outcomeNotifications[0].user_id).toBe(tech.id);

    if (row.status === "COMPLETED") {
      expect(row).toMatchObject({
        reviewed_by: service.id,
        review_note: "并发验收通过备注",
      });
      expect(row.completed_at).not.toBeNull();
      expect(events[0]).toEqual({
        action: "SERVICE_REVIEW_APPROVE",
        actor_id: service.id,
        reason: "并发验收通过备注",
      });
      expect(outcomeNotifications[0].title).toBe("工单验收通过");
      const board = await getMobileTaskBoard(tech, "all");
      expect(board.historyTasks).toContainEqual(expect.objectContaining({
        id: order.id,
        status: "COMPLETED",
        isReadOnly: true,
      }));
    } else {
      expect(row).toMatchObject({
        status: "IN_SERVICE",
        reviewed_by: admin.id,
        review_note: "并发验收驳回原因",
        completed_at: null,
      });
      expect(events[0]).toEqual({
        action: "SERVICE_REVIEW_REJECT",
        actor_id: admin.id,
        reason: "并发验收驳回原因",
      });
      expect(outcomeNotifications[0].title).toBe("工单验收驳回");
      const board = await getMobileTaskBoard(tech, "rejected");
      expect(board.currentTasks).toContainEqual(expect.objectContaining({
        id: order.id,
        isRejected: true,
        rejectReason: "并发验收驳回原因",
      }));
    }

    await expectApiError(
      approveWorkOrderReview(actorPayload(service), order.id, { version: 6 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(admin), order.id, { version: 6, reason: "重复验收应拒绝" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );

    const report = await getWorkOrderReport(admin, {}, new Date("2026-12-31T10:00:00.000Z"));
    expect(report.total).toBe(1);
    expect(report.byStatus.find((item) => item.status === row.status)?.count).toBe(1);
    expect(report.bySource.find((item) => item.source === "SERVICE_MANUAL")?.count).toBe(1);
    expect(report.byAssignee).toEqual([
      expect.objectContaining({ assigneeId: tech.id, count: 1 }),
    ]);
  });
});

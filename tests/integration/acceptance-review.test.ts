import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole, UserStatus, WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import {
  approveWorkOrderReview,
  rejectWorkOrderReview,
  submitWorkOrderForReview,
} from "../../src/modules/work-orders/acceptance-review-service";
import { dispatchWorkOrder, reassignWorkOrder } from "../../src/modules/work-orders/dispatch-service";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";
import { getMobileTaskBoard } from "../../src/modules/work-orders/mobile-task-service";
import { createPublicRepairOrder } from "../../src/modules/work-orders/public-report-service";
import { cancelRepairOrder } from "../../src/modules/work-orders/review-service";
import { saveServiceRecordDraft } from "../../src/modules/work-orders/service-record-draft-service";
import { saveServiceRecord } from "../../src/modules/work-orders/service-record-service";
import {
  acceptWorkOrder,
  startWorkOrderService,
} from "../../src/modules/work-orders/technician-operation-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T38${randomUUID().slice(0, 8).toUpperCase()}`;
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
    [id, `acceptance-review-test-${randomUUID()}`, name, role, workerType, status],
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

async function createOrder(
  actor: TestActor,
  base: { customer: { id: string }; store: { id: string }; device: { id: string } },
  orderType: "REPAIR" | "INSPECTION" | "INSTALLATION",
  description: string,
  now: Date,
) {
  const order = await createManualWorkOrder(actorPayload(actor), {
    idempotencyKey: randomUUID(),
    orderType,
    customerId: base.customer.id,
    storeId: base.store.id,
    deviceId: base.device.id,
    contactName: `${prefix}-联系人`,
    contactPhone: "13800003800",
    storeNameInput: `${prefix}-门店快照`,
    serviceAddress: `${prefix}-地址快照`,
    faultDescription: description,
    expectedVisitAt: "2026-12-31T09:30",
    priority: "NORMAL",
    serviceType: orderType === "REPAIR" ? "IN_WARRANTY" : null,
    handlingMethod: "ONSITE",
    feeAmount: null,
  }, now);
  workOrderIds.add(order.id);
  return order;
}

async function advanceToInService(
  orderId: string,
  technician: TestActor,
  service: TestActor,
  times: { dispatchedAt: Date; acceptedAt: Date; arrivedAt: Date },
) {
  await dispatchWorkOrder(
    actorPayload(service),
    orderId,
    { version: 0, technicianId: technician.id },
    times.dispatchedAt,
  );
  await acceptWorkOrder(actorPayload(technician), orderId, { version: 1 }, times.acceptedAt);
  return startWorkOrderService(actorPayload(technician), orderId, { version: 2 }, times.arrivedAt);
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

describe("work order acceptance review lifecycle", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await db.connect();
  });

  afterEach(async () => {
    const ids = [...workOrderIds];
    if (ids.length > 0) {
      await db.query("DELETE FROM service_record_write_requests WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM service_record_drafts WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM attachments WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM service_records WHERE work_order_id = ANY($1::uuid[])", [ids]);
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

  it("submits, rejects, supplements, resubmits, completes, and locks the terminal state", async () => {
    const admin = await createActor("ADMIN", { name: "验收管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "验收客服" });
    const techA = await createActor("TECHNICIAN", { name: "验收维修员甲" });
    const techB = await createActor("TECHNICIAN", { name: "验收维修员乙", workerType: "OUTSOURCED" });
    const warehouse = await createActor("WAREHOUSE", { name: "验收库管" });
    const base = await createBase(admin.id, "MAIN");
    const order = await createOrder(admin, base, "REPAIR", "验收流程测试工单", new Date("2026-12-31T01:00:00.000Z"));

    const dispatchedAt = new Date("2026-12-31T01:05:00.000Z");
    const acceptedAt = new Date("2026-12-31T01:10:00.000Z");
    const arrivedAt = new Date("2026-12-31T01:15:00.000Z");

    await expectApiError(
      approveWorkOrderReview(actorPayload(service), order.id, { version: 0 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(admin), order.id, { version: 0, reason: "尚未进入验收" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );

    await dispatchWorkOrder(
      actorPayload(service),
      order.id,
      { version: 0, technicianId: techA.id },
      dispatchedAt,
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(techA), order.id, { version: 1 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await acceptWorkOrder(actorPayload(techA), order.id, { version: 1 }, acceptedAt);
    await expectApiError(
      submitWorkOrderForReview(actorPayload(techA), order.id, { version: 2 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    const started = await startWorkOrderService(actorPayload(techA), order.id, { version: 2 }, arrivedAt);
    expect(started).toMatchObject({ status: "IN_SERVICE", version: 3, serviceRecord: null });

    await expectApiError(
      submitWorkOrderForReview(actorPayload(techA), order.id, { version: 3 }),
      409,
      "SERVICE_RECORD_REQUIRED",
      "服务记录",
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(service), order.id, { version: 3 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(admin), order.id, { version: 3 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(techB), order.id, { version: 3 }),
      403,
      "WORK_ORDER_OUT_OF_SCOPE",
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(warehouse), order.id, { version: 3 }),
      403,
      "FORBIDDEN",
    );

    const validRepair = {
      result: "COMPLETED" as const,
      actualFault: "扫码模块无响应",
      solution: "更换扫码模块并重新校准",
      notes: "更换后测试通过",
    };
    const savedAt = new Date("2026-12-31T01:30:00.000Z");
    const saved = await saveServiceRecord(actorPayload(techA), order.id, {
      version: 3,
      ...validRepair,
    }, savedAt);
    expect(saved).toMatchObject({
      status: "IN_SERVICE",
      version: 4,
      serviceRecord: { ...validRepair, submittedAt: null },
    });
    const recordId = saved.serviceRecord!.id;

    const draftSaved = await saveServiceRecordDraft(actorPayload(techA), order.id, {
      clientRevision: 1,
      workOrderVersion: 4,
      result: "COMPLETED",
      actualFault: "临时草稿故障",
      solution: "临时草稿方案",
      notes: null,
    }, new Date("2026-12-31T01:35:00.000Z"));
    expect(draftSaved.applied).toBe(true);

    await expectApiError(
      submitWorkOrderForReview(actorPayload(techA), order.id, { version: 3 }),
      409,
      "WORK_ORDER_VERSION_CONFLICT",
    );
    const draftBeforeSubmit = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM service_record_drafts WHERE work_order_id = $1",
      [order.id],
    );
    expect(draftBeforeSubmit.rows[0].count).toBe(1);

    const submittedAt = new Date("2026-12-31T01:45:00.000Z");
    const submitted = await submitWorkOrderForReview(actorPayload(techA), order.id, { version: 4 }, submittedAt);
    expect(submitted).toMatchObject({
      status: "PENDING_REVIEW",
      version: 5,
      submittedReviewAt: submittedAt.toISOString(),
      reviewedBy: null,
      reviewedAt: null,
      reviewNote: null,
      completedAt: null,
      assigneeId: techA.id,
      serviceRecord: {
        id: recordId,
        ...validRepair,
        submittedAt: submittedAt.toISOString(),
      },
    });
    const draftAfterSubmit = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM service_record_drafts WHERE work_order_id = $1",
      [order.id],
    );
    expect(draftAfterSubmit.rows[0].count).toBe(0);

    const pendingBoard = await getMobileTaskBoard(actorPayload(techA), "all");
    expect(pendingBoard.currentTasks).toContainEqual(expect.objectContaining({
      id: order.id,
      status: "PENDING_REVIEW",
      isReadOnly: false,
    }));
    expect(pendingBoard.counts.pendingReview).toBe(1);

    await expectApiError(
      saveServiceRecord(actorPayload(techA), order.id, { version: 5, ...validRepair }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(techA), order.id, { version: 5 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      approveWorkOrderReview(actorPayload(techA), order.id, { version: 5 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(warehouse), order.id, { version: 5, reason: "仓库越权驳回" }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      approveWorkOrderReview(actorPayload(service), order.id, { version: 4 }),
      409,
      "WORK_ORDER_VERSION_CONFLICT",
    );
    await expect(
      rejectWorkOrderReview(actorPayload(service), order.id, { version: 5, reason: "   " }),
    ).rejects.toThrow();
    const unchangedPending = await db.query<{ status: string; version: number; review_note: string | null }>(
      "SELECT status, version, review_note FROM work_orders WHERE id = $1",
      [order.id],
    );
    expect(unchangedPending.rows[0]).toEqual({ status: "PENDING_REVIEW", version: 5, review_note: null });

    const rejectReason = "现场照片不清晰，请补充处理说明";
    const rejectedAt = new Date("2026-12-31T02:00:00.000Z");
    const rejected = await rejectWorkOrderReview(actorPayload(service), order.id, {
      version: 5,
      reason: `  ${rejectReason}  `,
    }, rejectedAt);
    expect(rejected).toMatchObject({
      status: "IN_SERVICE",
      version: 6,
      submittedReviewAt: submittedAt.toISOString(),
      reviewedBy: service.id,
      reviewer: { id: service.id, name: service.name },
      reviewedAt: rejectedAt.toISOString(),
      reviewNote: rejectReason,
      completedAt: null,
      assigneeId: techA.id,
      serviceRecord: {
        id: recordId,
        ...validRepair,
        submittedAt: submittedAt.toISOString(),
      },
    });

    const rejectedBoard = await getMobileTaskBoard(actorPayload(techA), "rejected");
    expect(rejectedBoard.currentTasks).toContainEqual(expect.objectContaining({
      id: order.id,
      status: "IN_SERVICE",
      isRejected: true,
      rejectReason,
    }));
    const serviceBoard = await getMobileTaskBoard(actorPayload(techA), "service");
    expect(serviceBoard.currentTasks.some((item) => item.id === order.id)).toBe(false);

    const supplementedAt = new Date("2026-12-31T02:10:00.000Z");
    const supplemented = await saveServiceRecord(actorPayload(techA), order.id, {
      version: 6,
      ...validRepair,
      notes: "已补充现场照片与处理说明",
    }, supplementedAt);
    expect(supplemented).toMatchObject({
      status: "IN_SERVICE",
      version: 7,
      reviewNote: rejectReason,
      serviceRecord: {
        id: recordId,
        notes: "已补充现场照片与处理说明",
        submittedAt: submittedAt.toISOString(),
      },
    });

    const resubmittedAt = new Date("2026-12-31T02:20:00.000Z");
    const resubmitted = await submitWorkOrderForReview(actorPayload(techA), order.id, { version: 7 }, resubmittedAt);
    expect(resubmitted).toMatchObject({
      status: "PENDING_REVIEW",
      version: 8,
      submittedReviewAt: resubmittedAt.toISOString(),
      reviewedBy: service.id,
      reviewedAt: rejectedAt.toISOString(),
      reviewNote: rejectReason,
      completedAt: null,
      serviceRecord: {
        id: recordId,
        notes: "已补充现场照片与处理说明",
        submittedAt: resubmittedAt.toISOString(),
      },
    });

    await expectApiError(
      approveWorkOrderReview(actorPayload(techA), order.id, { version: 8 }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(warehouse), order.id, { version: 8, reason: "仓库越权驳回" }),
      403,
      "FORBIDDEN",
    );

    const approveNote = "验收通过，现场已复核";
    const completedAt = new Date("2026-12-31T02:30:00.000Z");
    const completed = await approveWorkOrderReview(actorPayload(admin), order.id, {
      version: 8,
      note: `  ${approveNote}  `,
    }, completedAt);
    expect(completed).toMatchObject({
      status: "COMPLETED",
      version: 9,
      submittedReviewAt: resubmittedAt.toISOString(),
      reviewedBy: admin.id,
      reviewer: { id: admin.id, name: admin.name },
      reviewedAt: completedAt.toISOString(),
      reviewNote: approveNote,
      completedAt: completedAt.toISOString(),
      assigneeId: techA.id,
      serviceRecord: {
        id: recordId,
        notes: "已补充现场照片与处理说明",
        submittedAt: resubmittedAt.toISOString(),
      },
    });

    const completedBoard = await getMobileTaskBoard(actorPayload(techA), "all");
    expect(completedBoard.currentTasks.some((item) => item.id === order.id)).toBe(false);
    expect(completedBoard.historyTasks).toContainEqual(expect.objectContaining({
      id: order.id,
      status: "COMPLETED",
      isReadOnly: true,
    }));

    const events = await db.query<{
      action: string;
      from_status: string | null;
      to_status: string | null;
      from_assignee_id: string | null;
      to_assignee_id: string | null;
      actor_id: string | null;
      actor_name_snapshot: string;
      reason: string | null;
      created_at: Date;
    }>(
      `SELECT action, from_status, to_status, from_assignee_id, to_assignee_id,
              actor_id, actor_name_snapshot, reason, created_at
       FROM work_order_events WHERE work_order_id = $1
       ORDER BY created_at ASC, id ASC`,
      [order.id],
    );
    expect(events.rows.map((event) => event.action)).toEqual([
      "SERVICE_CREATE_MANUAL",
      "SERVICE_DISPATCH",
      "TECHNICIAN_ACCEPT",
      "TECHNICIAN_START_SERVICE",
      "TECHNICIAN_SUBMIT_REVIEW",
      "SERVICE_REVIEW_REJECT",
      "TECHNICIAN_SUBMIT_REVIEW",
      "SERVICE_REVIEW_APPROVE",
    ]);
    expect(events.rows[4]).toMatchObject({
      from_status: "IN_SERVICE",
      to_status: "PENDING_REVIEW",
      from_assignee_id: null,
      to_assignee_id: null,
      actor_id: techA.id,
      actor_name_snapshot: techA.name,
      reason: null,
    });
    expect(events.rows[4].created_at.toISOString()).toBe(submittedAt.toISOString());
    expect(events.rows[5]).toMatchObject({
      from_status: "PENDING_REVIEW",
      to_status: "IN_SERVICE",
      from_assignee_id: null,
      to_assignee_id: null,
      actor_id: service.id,
      actor_name_snapshot: service.name,
      reason: rejectReason,
    });
    expect(events.rows[5].created_at.toISOString()).toBe(rejectedAt.toISOString());
    expect(events.rows[6]).toMatchObject({
      from_status: "IN_SERVICE",
      to_status: "PENDING_REVIEW",
      actor_id: techA.id,
      reason: null,
    });
    expect(events.rows[6].created_at.toISOString()).toBe(resubmittedAt.toISOString());
    expect(events.rows[7]).toMatchObject({
      from_status: "PENDING_REVIEW",
      to_status: "COMPLETED",
      from_assignee_id: null,
      to_assignee_id: null,
      actor_id: admin.id,
      actor_name_snapshot: admin.name,
      reason: approveNote,
    });
    expect(events.rows[7].created_at.toISOString()).toBe(completedAt.toISOString());

    await expectApiError(
      saveServiceRecord(actorPayload(techA), order.id, { version: 9, ...validRepair }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      submitWorkOrderForReview(actorPayload(techA), order.id, { version: 9 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      approveWorkOrderReview(actorPayload(service), order.id, { version: 9 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(admin), order.id, { version: 9, reason: "终态不能重开" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      reassignWorkOrder(actorPayload(service), order.id, {
        version: 9,
        technicianId: techB.id,
        reason: "终态不可改派",
      }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );

    const finalRow = await db.query<{
      status: string;
      version: number;
      reviewed_by: string | null;
      review_note: string | null;
      completed_at: Date | null;
    }>(
      "SELECT status, version, reviewed_by, review_note, completed_at FROM work_orders WHERE id = $1",
      [order.id],
    );
    expect(finalRow.rows[0]).toMatchObject({
      status: "COMPLETED",
      version: 9,
      reviewed_by: admin.id,
      review_note: approveNote,
    });
    expect(finalRow.rows[0].completed_at?.toISOString()).toBe(completedAt.toISOString());
    const finalEventCount = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM work_order_events WHERE work_order_id = $1",
      [order.id],
    );
    expect(finalEventCount.rows[0].count).toBe(8);
  });

  it("keeps cancelled orders terminal and closed to review operations", async () => {
    const admin = await createActor("ADMIN", { name: "终止管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "终止客服" });
    const created = await createPublicRepairOrder({
      idempotencyKey: randomUUID(),
      contactName: `${prefix}-取消联系人`,
      contactPhone: "13800003801",
      storeName: `${prefix}-取消门店`,
      serviceAddress: `${prefix}-取消地址`,
      serialNo: `${prefix}-CANCEL-SN`,
      productSeries: `${prefix}-取消系列`,
      faultDescription: "取消终态验证",
      expectedVisitAt: null,
    }, new Date("2026-12-31T03:00:00.000Z"));
    workOrderIds.add(created.workOrderId);
    const cancelled = await cancelRepairOrder(actorPayload(service), created.workOrderId, {
      version: 0,
      cancelType: "TEST",
      cancelReason: "终态验证取消工单",
    }, new Date("2026-12-31T03:05:00.000Z"));
    expect(cancelled).toMatchObject({ status: "CANCELLED", version: 1 });

    await expectApiError(
      approveWorkOrderReview(actorPayload(service), created.workOrderId, { version: 1 }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    await expectApiError(
      rejectWorkOrderReview(actorPayload(admin), created.workOrderId, { version: 1, reason: "已取消不能驳回" }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
    const row = await db.query<{ status: string; version: number; review_note: string | null }>(
      "SELECT status, version, review_note FROM work_orders WHERE id = $1",
      [created.workOrderId],
    );
    expect(row.rows[0]).toEqual({ status: "CANCELLED", version: 1, review_note: null });
  });

  it("serializes concurrent approvals and rejections without duplicate history", async () => {
    const admin = await createActor("ADMIN", { name: "并发管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "并发客服" });
    const tech = await createActor("TECHNICIAN", { name: "并发维修员" });
    const base = await createBase(admin.id, "CONCURRENT");

    async function preparePendingReview(suffix: string, baseTime: Date) {
      const order = await createOrder(admin, base, "REPAIR", `并发验收工单-${suffix}`, baseTime);
      await advanceToInService(order.id, tech, service, {
        dispatchedAt: new Date(baseTime.getTime() + 5 * 60_000),
        acceptedAt: new Date(baseTime.getTime() + 10 * 60_000),
        arrivedAt: new Date(baseTime.getTime() + 15 * 60_000),
      });
      await saveServiceRecord(actorPayload(tech), order.id, {
        version: 3,
        result: "COMPLETED",
        actualFault: "并发测试故障",
        solution: "并发测试处理方案",
        notes: "并发测试备注",
      }, new Date(baseTime.getTime() + 20 * 60_000));
      const submitted = await submitWorkOrderForReview(
        actorPayload(tech),
        order.id,
        { version: 4 },
        new Date(baseTime.getTime() + 25 * 60_000),
      );
      expect(submitted).toMatchObject({ status: "PENDING_REVIEW", version: 5 });
      return order;
    }

    const orderA = await preparePendingReview("A", new Date("2026-12-31T04:00:00.000Z"));
    const [approveOutcome, rejectOutcome] = await Promise.allSettled([
      approveWorkOrderReview(actorPayload(service), orderA.id, {
        version: 5,
        note: "并发验收通过备注",
      }, new Date("2026-12-31T05:00:00.000Z")),
      rejectWorkOrderReview(actorPayload(admin), orderA.id, {
        version: 5,
        reason: "并发验收驳回原因",
      }, new Date("2026-12-31T05:00:01.000Z")),
    ]);
    const outcomes = [approveOutcome, rejectOutcome];
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const failed = outcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult;
    expect(failed.reason).toBeInstanceOf(ApiError);
    expect(failed.reason).toMatchObject({ status: 409, code: "INVALID_WORK_ORDER_STATE" });

    const finalA = await db.query<{
      status: string;
      version: number;
      reviewed_by: string | null;
      review_note: string | null;
      completed_at: Date | null;
    }>(
      "SELECT status, version, reviewed_by, review_note, completed_at FROM work_orders WHERE id = $1",
      [orderA.id],
    );
    const rowA = finalA.rows[0];
    expect(rowA.version).toBe(6);
    const eventsA = await db.query<{
      action: string;
      actor_id: string | null;
      reason: string | null;
    }>(
      `SELECT action, actor_id, reason FROM work_order_events
       WHERE work_order_id = $1 AND action IN ('SERVICE_REVIEW_APPROVE', 'SERVICE_REVIEW_REJECT')`,
      [orderA.id],
    );
    expect(eventsA.rows).toHaveLength(1);
    if (rowA.status === "COMPLETED") {
      expect(rowA).toMatchObject({
        reviewed_by: service.id,
        review_note: "并发验收通过备注",
      });
      expect(rowA.completed_at).not.toBeNull();
      expect(eventsA.rows[0]).toEqual({
        action: "SERVICE_REVIEW_APPROVE",
        actor_id: service.id,
        reason: "并发验收通过备注",
      });
    } else {
      expect(rowA).toMatchObject({
        status: "IN_SERVICE",
        reviewed_by: admin.id,
        review_note: "并发验收驳回原因",
        completed_at: null,
      });
      expect(eventsA.rows[0]).toEqual({
        action: "SERVICE_REVIEW_REJECT",
        actor_id: admin.id,
        reason: "并发验收驳回原因",
      });
    }

    const orderB = await preparePendingReview("B", new Date("2026-12-31T06:00:00.000Z"));
    const [firstApprove, secondApprove] = await Promise.allSettled([
      approveWorkOrderReview(actorPayload(service), orderB.id, {
        version: 5,
        note: "重复验收备注一",
      }, new Date("2026-12-31T07:00:00.000Z")),
      approveWorkOrderReview(actorPayload(service), orderB.id, {
        version: 5,
        note: "重复验收备注二",
      }, new Date("2026-12-31T07:00:01.000Z")),
    ]);
    const approveOutcomes = [firstApprove, secondApprove];
    expect(approveOutcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const failedApprove = approveOutcomes.find((outcome) => outcome.status === "rejected") as PromiseRejectedResult;
    expect(failedApprove.reason).toBeInstanceOf(ApiError);
    expect(failedApprove.reason).toMatchObject({ status: 409, code: "INVALID_WORK_ORDER_STATE" });

    const finalB = await db.query<{
      status: string;
      version: number;
      reviewed_by: string | null;
      review_note: string | null;
    }>(
      "SELECT status, version, reviewed_by, review_note FROM work_orders WHERE id = $1",
      [orderB.id],
    );
    expect(finalB.rows[0]).toMatchObject({
      status: "COMPLETED",
      version: 6,
      reviewed_by: service.id,
    });
    expect(["重复验收备注一", "重复验收备注二"]).toContain(finalB.rows[0].review_note);
    const eventsB = await db.query<{ action: string; reason: string | null }>(
      "SELECT action, reason FROM work_order_events WHERE work_order_id = $1 AND action = 'SERVICE_REVIEW_APPROVE'",
      [orderB.id],
    );
    expect(eventsB.rows).toEqual([{
      action: "SERVICE_REVIEW_APPROVE",
      reason: finalB.rows[0].review_note,
    }]);
  });
});

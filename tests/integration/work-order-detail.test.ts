import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole, UserStatus, WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import { getWorkOrderDetail } from "../../src/modules/work-orders/detail-service";
import {
  detailFeeText,
  detailHandlingMethodText,
  detailServiceTypeText,
  displayText,
} from "../../src/modules/work-orders/detail-display";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";
import { createPublicRepairOrder } from "../../src/modules/work-orders/public-report-service";
import { cancelRepairOrder, confirmRepairOrder, updateRepairOrderReviewInfo } from "../../src/modules/work-orders/review-service";
import { createTechnicianWorkOrder } from "../../src/modules/work-orders/technician-create-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T32${randomUUID().slice(0, 8).toUpperCase()}`;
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
    [id, `wo-detail-test-${randomUUID()}`, name, role, workerType, status],
  );
  actorIds.push(id);
  return { id, name, role, workerType, status };
}

async function createBase(actorId: string, suffix: string, options: { model?: string | null } = {}) {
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
    ...(options.model === null ? {} : { model: options.model ?? `${prefix}-型号-${suffix}` }),
  });
  return { customer, store, device };
}

function manualActor(actor: TestActor) {
  return { id: actor.id, name: actor.name, role: actor.role };
}

function techActor(actor: TestActor) {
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
    contactPhone: "13800003200",
    storeNameInput: `${prefix}-门店快照`,
    serviceAddress: `${prefix}-地址快照`,
    faultDescription: `${prefix}-任务说明`,
    expectedVisitAt: "2026-12-24T09:30",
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
    contactPhone: "13900003200",
    storeNameInput: `${prefix}-维修员门店快照`,
    serviceAddress: `${prefix}-维修员地址快照`,
    faultDescription: `${prefix}-维修员安装说明`,
    expectedVisitAt: "2026-12-26T09:00",
    priority: "NORMAL",
    handlingMethod: "ONSITE",
    ...overrides,
  };
}

function publicInput(overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    contactName: `${prefix}-客户联系人`,
    contactPhone: "13700003200",
    storeName: `${prefix}-客户填写门店`,
    serviceAddress: `${prefix}-客户填写地址`,
    serialNo: `${prefix}-UNMATCHED-SN`,
    productSeries: `${prefix}-客户填写系列`,
    faultDescription: `${prefix}-客户故障描述`,
    expectedVisitAt: "2026-12-26T09:30",
    ...overrides,
  };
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
    const apiError = error as ApiError;
    expect(apiError.status).toBe(status);
    expect(apiError.code).toBe(code);
    return apiError;
  }
  throw new Error(`Expected ApiError ${status} ${code}`);
}

describe("work order detail", () => {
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

  it("returns complete creation, type, fee, audit and attachment data for the public repair flow", async () => {
    const admin = await createActor("ADMIN", { name: "验收管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "验收客服" });
    const base = await createBase(admin.id, "FLOW");

    const created = await createPublicRepairOrder(
      publicInput({
        serialNo: base.device.serialNo,
        storeName: base.store.name,
        serviceAddress: base.store.address,
        productSeries: `${prefix}-客户原始系列`,
      }),
      new Date("2026-12-25T01:00:00.000Z"),
    );
    workOrderIds.add(created.workOrderId);

    await updateRepairOrderReviewInfo(
      { id: service.id, name: service.name },
      created.workOrderId,
      {
        version: 0,
        priority: "HIGH",
        serviceType: "IN_WARRANTY",
        handlingMethod: "ONSITE",
        feeAmount: "120.5",
      },
      new Date("2026-12-25T02:00:00.000Z"),
    );
    await confirmRepairOrder(
      { id: service.id, name: service.name },
      created.workOrderId,
      { version: 1 },
      new Date("2026-12-25T03:00:00.000Z"),
    );

    const attachmentId = randomUUID();
    await db.query(
      `INSERT INTO attachments
         (id, work_order_id, category, storage_key, original_name, mime_type, size_bytes, uploaded_by, created_at)
       VALUES ($1, $2, 'REPORT'::"AttachmentCategory", $3, $4, 'image/png', 2048, NULL, $5)`,
      [attachmentId, created.workOrderId, `${prefix}/report.png`, `${prefix}-report.png`, new Date("2026-12-25T01:05:00.000Z")],
    );

    const detail = await getWorkOrderDetail(admin, created.workOrderId);
    expect(detail).toMatchObject({
      id: created.workOrderId,
      orderNo: created.orderNo,
      orderType: "REPAIR",
      source: "CUSTOMER_QR",
      status: "PENDING_DISPATCH",
      priority: "HIGH",
      version: 2,
      creatorType: "CUSTOMER",
      createdBy: null,
      creatorNameSnapshot: "客户自助",
      creator: null,
      customerId: base.customer.id,
      customer: { id: base.customer.id, customerCode: base.customer.customerCode, name: base.customer.name },
      storeId: base.store.id,
      store: { id: base.store.id, storeCode: base.store.storeCode, name: base.store.name, address: base.store.address },
      deviceId: base.device.id,
      device: { id: base.device.id, deviceCode: base.device.deviceCode, serialNo: base.device.serialNo },
      storeNameInput: base.store.name,
      serialNoSnapshot: base.device.serialNo,
      productSeries: base.device.productSeries,
      productModel: base.device.model,
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
      feeAmount: "120.50",
      expectedVisitAt: "2026-12-26T01:30:00.000Z",
      assigneeId: null,
      assignee: null,
      dispatchedBy: null,
      dispatcher: null,
      dispatchedAt: null,
      confirmedBy: service.id,
      confirmer: { id: service.id, name: service.name, role: "CUSTOMER_SERVICE" },
      confirmedAt: "2026-12-25T03:00:00.000Z",
      acceptedAt: null,
      arrivedAt: null,
      submittedReviewAt: null,
      reviewedBy: null,
      reviewer: null,
      reviewedAt: null,
      completedAt: null,
      cancelType: null,
      cancelReason: null,
      previousOrderId: null,
      previousOrder: null,
      createdAt: "2026-12-25T01:00:00.000Z",
    });

    expect(detail.attachments).toEqual([
      {
        id: attachmentId,
        category: "REPORT",
        originalName: `${prefix}-report.png`,
        mimeType: "image/png",
        sizeBytes: 2048,
        uploadedBy: null,
        uploader: null,
        createdAt: "2026-12-25T01:05:00.000Z",
      },
    ]);
    expect(detail.events.map((event) => ({
      action: event.action,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      actorId: event.actorId,
      actorNameSnapshot: event.actorNameSnapshot,
      reason: event.reason,
      createdAt: event.createdAt,
    }))).toEqual([
      {
        action: "CUSTOMER_SUBMIT",
        fromStatus: null,
        toStatus: "PENDING_CONFIRM",
        actorId: null,
        actorNameSnapshot: "客户自助",
        reason: null,
        createdAt: "2026-12-25T01:00:00.000Z",
      },
      {
        action: "SERVICE_UPDATE_INFO",
        fromStatus: "PENDING_CONFIRM",
        toStatus: "PENDING_CONFIRM",
        actorId: service.id,
        actorNameSnapshot: service.name,
        reason: "更新资料：优先级、服务类型、处理方式、费用",
        createdAt: "2026-12-25T02:00:00.000Z",
      },
      {
        action: "SERVICE_CONFIRM",
        fromStatus: "PENDING_CONFIRM",
        toStatus: "PENDING_DISPATCH",
        actorId: service.id,
        actorNameSnapshot: service.name,
        reason: null,
        createdAt: "2026-12-25T03:00:00.000Z",
      },
    ]);
    expect(detail.events[0]).toMatchObject({ actorId: null, fromAssigneeId: null, toAssigneeId: null });
    expect(detail.events[1]).toMatchObject({ actor: { id: service.id }, fromAssignee: null, toAssignee: null });
    expect(detail.events[2]).toMatchObject({ actor: { id: service.id }, fromAssignee: null, toAssignee: null });

    const serviceView = await getWorkOrderDetail(service, created.workOrderId);
    expect(serviceView.orderNo).toBe(detail.orderNo);
  });

  it("keeps type-specific empty and not-applicable values explicit for inspection, installation and unmatched orders", async () => {
    const admin = await createActor("ADMIN", { name: "类型管理员" });
    const base = await createBase(admin.id, "TYPE", { model: null });

    const inspection = await createManualWorkOrder(
      manualActor(admin),
      manualInput(base, {
        orderType: "INSPECTION",
        serviceType: null,
        handlingMethod: null,
        feeAmount: null,
        expectedVisitAt: null,
      }),
      new Date("2026-12-25T04:00:00.000Z"),
    );
    workOrderIds.add(inspection.id);
    const inspectionDetail = await getWorkOrderDetail(admin, inspection.id);
    expect(inspectionDetail).toMatchObject({
      orderType: "INSPECTION",
      source: "SERVICE_MANUAL",
      status: "PENDING_DISPATCH",
      creatorType: "USER",
      createdBy: admin.id,
      creatorNameSnapshot: admin.name,
      creator: { id: admin.id, name: admin.name, role: "ADMIN" },
      customer: { id: base.customer.id },
      store: { id: base.store.id },
      device: { id: base.device.id, model: null },
      productModel: null,
      expectedVisitAt: null,
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: null,
      assignee: null,
      dispatcher: null,
      dispatchedAt: null,
      confirmer: null,
      confirmedAt: null,
    });
    expect(detailServiceTypeText(inspectionDetail.orderType, inspectionDetail.serviceType)).toBe("不适用");
    expect(detailHandlingMethodText(inspectionDetail.handlingMethod)).toBe("现场处理");
    expect(detailFeeText(inspectionDetail.orderType, inspectionDetail.feeAmount)).toBe("不适用");
    expect(displayText(inspectionDetail.productModel)).toBe("未填写");
    expect(displayText(inspectionDetail.expectedVisitAt)).toBe("未填写");
    expect(inspectionDetail.events.map((event) => event.action)).toEqual(["SERVICE_CREATE_MANUAL"]);
    expect(inspectionDetail.events[0]).toMatchObject({
      fromStatus: null,
      toStatus: "PENDING_DISPATCH",
      fromAssigneeId: null,
      toAssigneeId: null,
      actorId: admin.id,
      actorNameSnapshot: admin.name,
      reason: null,
      createdAt: "2026-12-25T04:00:00.000Z",
    });

    const installation = await createManualWorkOrder(
      manualActor(admin),
      manualInput(base, {
        orderType: "INSTALLATION",
        serviceType: null,
        handlingMethod: "ONSITE",
        feeAmount: "0",
        expectedVisitAt: null,
      }),
      new Date("2026-12-25T05:00:00.000Z"),
    );
    workOrderIds.add(installation.id);
    const installationDetail = await getWorkOrderDetail(admin, installation.id);
    expect(installationDetail).toMatchObject({
      orderType: "INSTALLATION",
      source: "SERVICE_MANUAL",
      status: "PENDING_DISPATCH",
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: "0.00",
      expectedVisitAt: null,
    });
    expect(detailServiceTypeText(installationDetail.orderType, installationDetail.serviceType)).toBe("不适用");
    expect(detailHandlingMethodText(installationDetail.handlingMethod)).toBe("现场处理");
    expect(detailFeeText(installationDetail.orderType, installationDetail.feeAmount)).toBe("¥0.00（免费）");

    const unmatched = await createPublicRepairOrder(
      publicInput({
        serialNo: `${prefix}-NO-MATCH`,
        productSeries: `${prefix}-临时系列`,
        expectedVisitAt: null,
      }),
      new Date("2026-12-25T06:00:00.000Z"),
    );
    workOrderIds.add(unmatched.workOrderId);
    const unmatchedDetail = await getWorkOrderDetail(admin, unmatched.workOrderId);
    expect(unmatchedDetail).toMatchObject({
      orderType: "REPAIR",
      source: "CUSTOMER_QR",
      status: "PENDING_CONFIRM",
      creatorType: "CUSTOMER",
      createdBy: null,
      creatorNameSnapshot: "客户自助",
      customerId: null,
      customer: null,
      storeId: null,
      store: null,
      deviceId: null,
      device: null,
      serialNoSnapshot: `${prefix}-NO-MATCH`,
      productSeries: `${prefix}-临时系列`,
      productModel: null,
      expectedVisitAt: null,
      serviceType: null,
      handlingMethod: null,
      feeAmount: null,
      assignee: null,
      dispatcher: null,
      confirmer: null,
    });
    expect(detailServiceTypeText(unmatchedDetail.orderType, unmatchedDetail.serviceType)).toBe("未填写");
    expect(detailHandlingMethodText(unmatchedDetail.handlingMethod)).toBe("未填写");
    expect(detailFeeText(unmatchedDetail.orderType, unmatchedDetail.feeAmount)).toBe("未填写");
    expect(displayText(unmatchedDetail.productSeries)).toBe(`${prefix}-临时系列`);
    expect(unmatchedDetail.events.map((event) => event.action)).toEqual(["CUSTOMER_SUBMIT"]);
    expect(unmatchedDetail.events[0]).toMatchObject({
      toStatus: "PENDING_CONFIRM",
      actorId: null,
      actorNameSnapshot: "客户自助",
    });
  });

  it("keeps cancellation history and audit fields consistent", async () => {
    const admin = await createActor("ADMIN", { name: "作废管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "作废客服" });

    const created = await createPublicRepairOrder(
      publicInput({ serialNo: `${prefix}-CANCEL-SN` }),
      new Date("2026-12-25T07:00:00.000Z"),
    );
    workOrderIds.add(created.workOrderId);
    await cancelRepairOrder(
      { id: service.id, name: service.name },
      created.workOrderId,
      {
        version: 0,
        cancelType: "DUPLICATE",
        cancelReason: "与既有工单重复",
      },
      new Date("2026-12-25T07:30:00.000Z"),
    );

    const detail = await getWorkOrderDetail(admin, created.workOrderId);
    expect(detail).toMatchObject({
      status: "CANCELLED",
      version: 1,
      cancelType: "DUPLICATE",
      cancelReason: "与既有工单重复",
      confirmedBy: null,
      confirmedAt: null,
    });
    expect(detail.events.map((event) => ({
      action: event.action,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      actorNameSnapshot: event.actorNameSnapshot,
      reason: event.reason,
    }))).toEqual([
      {
        action: "CUSTOMER_SUBMIT",
        fromStatus: null,
        toStatus: "PENDING_CONFIRM",
        actorNameSnapshot: "客户自助",
        reason: null,
      },
      {
        action: "SERVICE_CANCEL",
        fromStatus: "PENDING_CONFIRM",
        toStatus: "CANCELLED",
        actorNameSnapshot: service.name,
        reason: "与既有工单重复",
      },
    ]);
  });

  it("enforces role scope for technicians, former assignees, warehouse staff and missing orders", async () => {
    const admin = await createActor("ADMIN", { name: "范围管理员" });
    const technicianA = await createActor("TECHNICIAN", { name: "范围维修员甲" });
    const technicianB = await createActor("TECHNICIAN", { name: "范围维修员乙", workerType: "OUTSOURCED" });
    const technicianC = await createActor("TECHNICIAN", { name: "范围维修员丙" });
    const warehouse = await createActor("WAREHOUSE", { name: "范围库管" });
    const base = await createBase(admin.id, "SCOPE");

    const techOrder = await createTechnicianWorkOrder(
      techActor(technicianA),
      techInput(base.device.serialNo, { orderType: "INSTALLATION" }),
      new Date("2026-12-25T08:00:00.000Z"),
    );
    workOrderIds.add(techOrder.id);

    const currentDetail = await getWorkOrderDetail(technicianA, techOrder.id);
    expect(currentDetail).toMatchObject({
      source: "TECHNICIAN_MANUAL",
      status: "PENDING_ACCEPT",
      creatorType: "USER",
      createdBy: technicianA.id,
      creatorNameSnapshot: technicianA.name,
      creator: { id: technicianA.id, role: "TECHNICIAN" },
      assigneeId: technicianA.id,
      assignee: { id: technicianA.id, workerType: "INTERNAL" },
      dispatchedBy: technicianA.id,
      dispatcher: { id: technicianA.id, role: "TECHNICIAN" },
      dispatchedAt: "2026-12-25T08:00:00.000Z",
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: null,
    });
    expect(currentDetail.events).toHaveLength(1);
    expect(currentDetail.events[0]).toMatchObject({
      action: "TECHNICIAN_CREATE_SELF_ASSIGNED",
      fromStatus: null,
      toStatus: "PENDING_ACCEPT",
      fromAssigneeId: null,
      toAssigneeId: technicianA.id,
      toAssignee: { id: technicianA.id, name: technicianA.name },
      actorId: technicianA.id,
      actorNameSnapshot: technicianA.name,
      reason: "本人（自动）",
      createdAt: "2026-12-25T08:00:00.000Z",
    });

    await db.query(
      "UPDATE work_orders SET assignee_id = $1, version = version + 1 WHERE id = $2",
      [technicianB.id, techOrder.id],
    );
    await db.query(
      `INSERT INTO work_order_events
         (id, work_order_id, action, from_status, to_status, from_assignee_id, to_assignee_id,
          actor_id, actor_name_snapshot, reason, created_at)
       VALUES ($1, $2, 'TEST_REASSIGN', 'PENDING_ACCEPT', 'PENDING_ACCEPT', $3, $4, $5, $6, '改派历史校验', $7)`,
      [
        randomUUID(),
        techOrder.id,
        technicianA.id,
        technicianB.id,
        admin.id,
        admin.name,
        new Date("2026-12-25T09:00:00.000Z"),
      ],
    );

    const formerAssigneeDetail = await getWorkOrderDetail(technicianA, techOrder.id);
    expect(formerAssigneeDetail).toMatchObject({
      assigneeId: technicianB.id,
      assignee: { id: technicianB.id, workerType: "OUTSOURCED" },
    });
    expect(formerAssigneeDetail.events.map((event) => event.action)).toEqual([
      "TECHNICIAN_CREATE_SELF_ASSIGNED",
      "TEST_REASSIGN",
    ]);
    expect(formerAssigneeDetail.events[1]).toMatchObject({
      fromAssigneeId: technicianA.id,
      fromAssignee: { id: technicianA.id, name: technicianA.name },
      toAssigneeId: technicianB.id,
      toAssignee: { id: technicianB.id, name: technicianB.name },
      actorId: admin.id,
      actorNameSnapshot: admin.name,
      reason: "改派历史校验",
    });

    const newAssigneeDetail = await getWorkOrderDetail(technicianB, techOrder.id);
    expect(newAssigneeDetail.assigneeId).toBe(technicianB.id);

    await expectApiError(getWorkOrderDetail(technicianC, techOrder.id), 403, "WORK_ORDER_OUT_OF_SCOPE");
    await expectApiError(getWorkOrderDetail(warehouse, techOrder.id), 403, "FORBIDDEN");
    await expectApiError(getWorkOrderDetail(admin, randomUUID()), 404, "WORK_ORDER_NOT_FOUND");
    await expect(getWorkOrderDetail(admin, "not-a-uuid")).rejects.toThrow();

    const unassigned = await createManualWorkOrder(
      manualActor(admin),
      manualInput(base),
      new Date("2026-12-25T10:00:00.000Z"),
    );
    workOrderIds.add(unassigned.id);
    await expectApiError(getWorkOrderDetail(technicianA, unassigned.id), 403, "WORK_ORDER_OUT_OF_SCOPE");
    const adminDetail = await getWorkOrderDetail(admin, unassigned.id);
    expect(adminDetail.assignee).toBeNull();
    expect(adminDetail.dispatcher).toBeNull();
  });
});

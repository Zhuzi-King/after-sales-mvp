import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole, UserStatus, WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import { formatWorkOrderReportCsv } from "../../src/modules/reports/work-order-report";
import { getWorkOrderReport } from "../../src/modules/reports/work-order-report-service";
import { dispatchWorkOrder } from "../../src/modules/work-orders/dispatch-service";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";
import { createPublicRepairOrder } from "../../src/modules/work-orders/public-report-service";
import { createTechnicianWorkOrder } from "../../src/modules/work-orders/technician-create-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T39R${randomUUID().slice(0, 8).toUpperCase()}`;
const workOrderIds = new Set<string>();
const actorIds: string[] = [];

type TestActor = PolicyUser & {
  name: string;
  workerType: WorkerType | null;
  status: UserStatus;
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
    [id, `report-test-${randomUUID()}`, name, role, workerType],
  );
  actorIds.push(id);
  return { id, name, role, workerType, status: "ACTIVE" };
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
    contactPhone: "13800003950",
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

function techInput(serialNo: string) {
  return {
    idempotencyKey: randomUUID(),
    orderType: "INSTALLATION",
    serialNo,
    contactName: `${prefix}-维修员联系人`,
    contactPhone: "13900003950",
    storeNameInput: `${prefix}-维修员门店快照`,
    serviceAddress: `${prefix}-维修员地址快照`,
    faultDescription: `${prefix}-维修员安装任务`,
    expectedVisitAt: "2026-12-31T09:30",
    priority: "NORMAL",
    handlingMethod: "ONSITE",
  };
}

function publicInput(serialNo: string) {
  return {
    idempotencyKey: randomUUID(),
    contactName: `${prefix}-报修联系人`,
    contactPhone: "13700003950",
    storeName: `${prefix}-客户填写门店`,
    serviceAddress: `${prefix}-客户填写地址`,
    serialNo,
    productSeries: `${prefix}-客户填写系列`,
    faultDescription: `${prefix}-屏幕无法触摸`,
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

describe("work order report statistics", () => {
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

  it("aggregates status, source, assignee and store dimensions with permission and date-range rules", async () => {
    const admin = await createActor("ADMIN", { name: "统计管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "统计客服" });
    const tech = await createActor("TECHNICIAN", { name: "统计维修员", workerType: "INTERNAL" });
    const warehouse = await createActor("WAREHOUSE", { name: "统计库管" });
    const baseA = await createBase(admin.id, "A");
    const baseB = await createBase(admin.id, "B");

    const orderA = await createManualWorkOrder(
      actorPayload(admin),
      manualInput(baseA),
      new Date("2026-12-20T02:00:00.000Z"),
    );
    workOrderIds.add(orderA.id);
    await dispatchWorkOrder(actorPayload(service), orderA.id, {
      version: 0,
      technicianId: tech.id,
    }, new Date("2026-12-20T03:00:00.000Z"));

    const orderB = await createManualWorkOrder(
      actorPayload(service),
      manualInput(baseB, {
        orderType: "INSPECTION",
        serviceType: null,
        handlingMethod: null,
        feeAmount: null,
      }),
      new Date("2026-12-21T02:00:00.000Z"),
    );
    workOrderIds.add(orderB.id);

    const orderBoundary = await createTechnicianWorkOrder(
      actorPayload(tech),
      techInput(baseA.device.serialNo),
      new Date("2026-12-21T16:30:00.000Z"),
    );
    workOrderIds.add(orderBoundary.id);

    const publicOrder = await createPublicRepairOrder(
      publicInput(`${prefix}-UNMATCHED-SN`),
      new Date("2026-12-23T02:00:00.000Z"),
    );
    workOrderIds.add(publicOrder.workOrderId);

    const orderOld = await createManualWorkOrder(
      actorPayload(admin),
      manualInput(baseA),
      new Date("2026-12-19T02:00:00.000Z"),
    );
    workOrderIds.add(orderOld.id);

    const now = new Date("2026-12-27T09:00:00.000Z");
    const all = await getWorkOrderReport(admin, {}, now);
    expect(all).toMatchObject({
      generatedAt: now.toISOString(),
      filters: { dateFrom: null, dateTo: null },
      total: 5,
    });
    expect(all.byStatus).toHaveLength(8);
    expect(Object.fromEntries(all.byStatus.map((row) => [row.status, row.count]))).toEqual({
      PENDING_CONFIRM: 1,
      PENDING_DISPATCH: 2,
      PENDING_ACCEPT: 2,
      PENDING_VISIT: 0,
      IN_SERVICE: 0,
      PENDING_REVIEW: 0,
      COMPLETED: 0,
      CANCELLED: 0,
    });
    expect(all.byStatus.find((row) => row.status === "PENDING_ACCEPT")?.label).toBe("待接单");
    expect(all.bySource).toEqual([
      { source: "CUSTOMER_QR", label: "扫码报修", count: 1 },
      { source: "SERVICE_MANUAL", label: "客服手工建单", count: 3 },
      { source: "TECHNICIAN_MANUAL", label: "维修员自助建单", count: 1 },
    ]);

    const techRow = all.byAssignee.find((row) => row.assigneeId === tech.id);
    expect(techRow).toMatchObject({
      assigneeId: tech.id,
      username: expect.any(String),
      workerType: "INTERNAL",
      count: 2,
    });
    expect(techRow?.label).toContain(tech.name);
    expect(techRow?.label).toContain("内部");
    expect(all.byAssignee.find((row) => row.assigneeId === null)).toMatchObject({
      label: "未分派",
      count: 3,
    });

    const storeARow = all.byStore.find((row) => row.storeId === baseA.store.id);
    expect(storeARow).toMatchObject({
      storeId: baseA.store.id,
      storeCode: baseA.store.storeCode,
      customerName: baseA.customer.name,
      count: 3,
    });
    expect(storeARow?.label).toContain(baseA.store.name);
    expect(storeARow?.label).toContain(baseA.customer.name);
    expect(all.byStore.find((row) => row.storeId === baseB.store.id)).toMatchObject({
      storeCode: baseB.store.storeCode,
      customerName: baseB.customer.name,
      count: 1,
    });
    expect(all.byStore.find((row) => row.storeId === null)).toMatchObject({
      label: "未关联门店",
      count: 1,
    });

    const ranged = await getWorkOrderReport(admin, {
      dateFrom: "2026-12-20",
      dateTo: "2026-12-22",
    }, now);
    expect(ranged).toMatchObject({
      filters: { dateFrom: "2026-12-20", dateTo: "2026-12-22" },
      total: 3,
    });
    expect(Object.fromEntries(ranged.byStatus.map((row) => [row.status, row.count]))).toMatchObject({
      PENDING_DISPATCH: 1,
      PENDING_ACCEPT: 2,
      PENDING_CONFIRM: 0,
    });
    expect(ranged.bySource).toEqual([
      { source: "CUSTOMER_QR", label: "扫码报修", count: 0 },
      { source: "SERVICE_MANUAL", label: "客服手工建单", count: 2 },
      { source: "TECHNICIAN_MANUAL", label: "维修员自助建单", count: 1 },
    ]);
    expect(ranged.byAssignee).toEqual([
      expect.objectContaining({ assigneeId: tech.id, count: 2 }),
      expect.objectContaining({ assigneeId: null, label: "未分派", count: 1 }),
    ]);
    expect(ranged.byStore).toEqual([
      expect.objectContaining({ storeId: baseA.store.id, count: 2 }),
      expect.objectContaining({ storeId: baseB.store.id, count: 1 }),
    ]);

    const csv = formatWorkOrderReportCsv(ranged);
    expect(csv).toContain("日期范围,统计维度,分组,数量");
    expect(csv).toContain("2026-12-20 至 2026-12-22,状态,待接单,2");
    expect(csv).toContain("2026-12-20 至 2026-12-22,状态,待分派,1");
    expect(csv).toContain("2026-12-20 至 2026-12-22,来源,维修员自助建单,1");
    expect(csv).toContain(`2026-12-20 至 2026-12-22,门店,`);

    const boundaryDay = await getWorkOrderReport(admin, {
      dateFrom: "2026-12-22",
      dateTo: "2026-12-22",
    }, now);
    expect(boundaryDay.total).toBe(1);
    expect(Object.fromEntries(boundaryDay.bySource.map((row) => [row.source, row.count]))).toEqual({
      CUSTOMER_QR: 0,
      SERVICE_MANUAL: 0,
      TECHNICIAN_MANUAL: 1,
    });

    const priorDay = await getWorkOrderReport(admin, {
      dateFrom: "2026-12-21",
      dateTo: "2026-12-21",
    }, now);
    expect(priorDay.total).toBe(1);

    const serviceReport = await getWorkOrderReport(service, {}, now);
    expect(serviceReport.total).toBe(5);

    await expectApiError(getWorkOrderReport(tech, {}), 403, "FORBIDDEN");
    await expectApiError(getWorkOrderReport(warehouse, {}), 403, "FORBIDDEN");
    await expect(
      getWorkOrderReport(admin, { dateFrom: "2026-12-22", dateTo: "2026-12-21" }),
    ).rejects.toThrow();
    await expect(getWorkOrderReport(admin, { dateFrom: "2026-02-30" })).rejects.toThrow();
    await expect(getWorkOrderReport(admin, { dateFrom: "2026-12-20", extra: "1" })).rejects.toThrow();
  });
});

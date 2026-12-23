import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole, UserStatus, WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import { listWorkOrders } from "../../src/modules/work-orders/list-service";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";
import { createPublicRepairOrder } from "../../src/modules/work-orders/public-report-service";
import { createTechnicianWorkOrder } from "../../src/modules/work-orders/technician-create-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T31${randomUUID().slice(0, 8).toUpperCase()}`;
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
    [id, `wo-list-test-${randomUUID()}`, name, role, workerType, status],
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
    contactPhone: "13800003100",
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
    contactPhone: "13900003100",
    storeNameInput: `${prefix}-维修员门店快照`,
    serviceAddress: `${prefix}-维修员地址快照`,
    faultDescription: `${prefix}-维修员安装说明`,
    expectedVisitAt: "2026-12-26T09:00",
    priority: "NORMAL",
    handlingMethod: "ONSITE",
    ...overrides,
  };
}

function manualActor(actor: TestActor) {
  return { id: actor.id, name: actor.name, role: actor.role };
}

function techActor(actor: TestActor) {
  return { id: actor.id, name: actor.name, role: actor.role };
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

describe("work order list query", () => {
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

  it("supports pagination, all filters and role-visible summary fields", async () => {
    const admin = await createActor("ADMIN", { name: "列表管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "列表客服" });
    const technician = await createActor("TECHNICIAN", { name: "列表维修员" });
    const baseA = await createBase(admin.id, "A");
    const baseB = await createBase(admin.id, "B");

    const adminRepair = await createManualWorkOrder(
      manualActor(admin),
      manualInput(baseA, {
        orderType: "REPAIR",
        priority: "HIGH",
        feeAmount: "120.5",
      }),
      new Date("2026-12-20T02:00:00.000Z"),
    );
    workOrderIds.add(adminRepair.id);

    const serviceInspection = await createManualWorkOrder(
      manualActor(service),
      manualInput(baseB, {
        orderType: "INSPECTION",
        priority: "NORMAL",
        serviceType: null,
        handlingMethod: null,
        feeAmount: null,
      }),
      new Date("2026-12-21T16:30:00.000Z"),
    );
    workOrderIds.add(serviceInspection.id);

    const serviceInstallation = await createManualWorkOrder(
      manualActor(service),
      manualInput(baseB, {
        orderType: "INSTALLATION",
        priority: "URGENT",
        serviceType: null,
        handlingMethod: "ONSITE",
        feeAmount: "0",
      }),
      new Date("2026-12-22T05:00:00.000Z"),
    );
    workOrderIds.add(serviceInstallation.id);

    const techOrder = await createTechnicianWorkOrder(
      techActor(technician),
      techInput(baseA.device.serialNo, { priority: "HIGH" }),
      new Date("2026-12-23T06:00:00.000Z"),
    );
    workOrderIds.add(techOrder.id);

    const publicResult = await createPublicRepairOrder(
      {
        idempotencyKey: randomUUID(),
        contactName: `${prefix}-匿名联系人`,
        contactPhone: "13700003100",
        storeName: `${prefix}-匿名门店`,
        serviceAddress: `${prefix}-匿名地址`,
        serialNo: baseA.device.serialNo,
        productSeries: `${prefix}-匿名系列`,
        faultDescription: `${prefix}-匿名故障`,
        expectedVisitAt: null,
      },
      new Date("2026-12-24T02:00:00.000Z"),
    );
    workOrderIds.add(publicResult.workOrderId);

    const firstPage = await listWorkOrders(admin, { serialNo: prefix, page: 1, pageSize: 2 });
    expect(firstPage).toMatchObject({ total: 5, page: 1, pageSize: 2 });
    expect(firstPage.workOrders.map((order) => order.orderNo)).toEqual([
      publicResult.orderNo,
      techOrder.orderNo,
    ]);

    const secondPage = await listWorkOrders(admin, { serialNo: prefix, page: 2, pageSize: 2 });
    expect(secondPage).toMatchObject({ total: 5, page: 2, pageSize: 2 });
    expect(secondPage.workOrders.map((order) => order.orderNo)).toEqual([
      serviceInstallation.orderNo,
      serviceInspection.orderNo,
    ]);

    const thirdPage = await listWorkOrders(admin, { serialNo: prefix, page: 3, pageSize: 2 });
    expect(thirdPage).toMatchObject({ total: 5, page: 3, pageSize: 2 });
    expect(thirdPage.workOrders.map((order) => order.orderNo)).toEqual([adminRepair.orderNo]);

    const inspection = await listWorkOrders(admin, { serialNo: prefix, orderType: "INSPECTION" });
    expect(inspection.workOrders.map((order) => order.orderNo)).toEqual([serviceInspection.orderNo]);

    const techSource = await listWorkOrders(admin, { serialNo: prefix, source: "TECHNICIAN_MANUAL" });
    expect(techSource.workOrders).toHaveLength(1);
    expect(techSource.workOrders[0]).toMatchObject({
      orderNo: techOrder.orderNo,
      orderType: "INSTALLATION",
      source: "TECHNICIAN_MANUAL",
      status: "PENDING_ACCEPT",
      assignee: { id: technician.id, name: technician.name },
      customer: { id: baseA.customer.id, name: baseA.customer.name },
      store: { id: baseA.store.id, name: baseA.store.name },
      device: { id: baseA.device.id, deviceCode: baseA.device.deviceCode },
      feeAmount: null,
      serviceType: null,
    });

    const pendingConfirm = await listWorkOrders(admin, { serialNo: prefix, status: "PENDING_CONFIRM" });
    expect(pendingConfirm.workOrders.map((order) => order.orderNo)).toEqual([publicResult.orderNo]);
    expect(pendingConfirm.workOrders[0]).toMatchObject({
      source: "CUSTOMER_QR",
      creatorType: "CUSTOMER",
      creatorNameSnapshot: "客户自助",
      assignee: null,
      device: { id: baseA.device.id },
    });

    const assigned = await listWorkOrders(admin, { serialNo: prefix, assigneeId: technician.id });
    expect(assigned.workOrders.map((order) => order.orderNo)).toEqual([techOrder.orderNo]);

    const urgent = await listWorkOrders(admin, { serialNo: prefix, priority: "URGENT" });
    expect(urgent.workOrders.map((order) => order.orderNo)).toEqual([serviceInstallation.orderNo]);

    const storeB = await listWorkOrders(admin, { serialNo: prefix, storeId: baseB.store.id });
    expect(storeB.workOrders.map((order) => order.orderNo)).toEqual([
      serviceInstallation.orderNo,
      serviceInspection.orderNo,
    ]);

    const byOrderNo = await listWorkOrders(admin, {
      serialNo: prefix,
      orderNo: adminRepair.orderNo.slice(-8).toLowerCase(),
    });
    expect(byOrderNo.workOrders.map((order) => order.orderNo)).toEqual([adminRepair.orderNo]);
    expect(byOrderNo.workOrders[0]).toMatchObject({
      orderType: "REPAIR",
      source: "SERVICE_MANUAL",
      priority: "HIGH",
      feeAmount: "120.50",
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
      customer: { id: baseA.customer.id },
      store: { id: baseA.store.id },
      device: { id: baseA.device.id },
      createdAt: "2026-12-20T02:00:00.000Z",
    });

    const dec22 = await listWorkOrders(admin, {
      serialNo: prefix,
      dateFrom: "2026-12-22",
      dateTo: "2026-12-22",
    });
    expect(dec22.workOrders.map((order) => order.orderNo)).toEqual([
      serviceInstallation.orderNo,
      serviceInspection.orderNo,
    ]);

    const combined = await listWorkOrders(admin, {
      serialNo: prefix,
      orderType: "INSTALLATION",
      source: "SERVICE_MANUAL",
    });
    expect(combined.workOrders.map((order) => order.orderNo)).toEqual([serviceInstallation.orderNo]);

    const serviceAll = await listWorkOrders(service, { serialNo: prefix, pageSize: 100 });
    expect(serviceAll.total).toBe(5);
  });

  it("limits technician queries to current and historically assigned work orders", async () => {
    const admin = await createActor("ADMIN");
    const technicianA = await createActor("TECHNICIAN", { name: "维修员甲" });
    const technicianB = await createActor("TECHNICIAN", {
      name: "维修员乙",
      workerType: "OUTSOURCED",
    });
    const technicianC = await createActor("TECHNICIAN", { name: "维修员丙" });
    const base = await createBase(admin.id, "SCOPE");

    const unassigned = await createManualWorkOrder(
      manualActor(admin),
      manualInput(base, { orderType: "REPAIR" }),
      new Date("2026-12-24T01:00:00.000Z"),
    );
    workOrderIds.add(unassigned.id);

    const orderA = await createTechnicianWorkOrder(
      techActor(technicianA),
      techInput(base.device.serialNo),
      new Date("2026-12-24T02:00:00.000Z"),
    );
    workOrderIds.add(orderA.id);

    const orderB = await createTechnicianWorkOrder(
      techActor(technicianB),
      techInput(base.device.serialNo),
      new Date("2026-12-24T03:00:00.000Z"),
    );
    workOrderIds.add(orderB.id);

    const orderC = await createTechnicianWorkOrder(
      techActor(technicianC),
      techInput(base.device.serialNo),
      new Date("2026-12-24T04:00:00.000Z"),
    );
    workOrderIds.add(orderC.id);

    await db.query(
      `INSERT INTO work_order_events
         (id, work_order_id, action, to_status, to_assignee_id, actor_id, actor_name_snapshot, reason)
       VALUES ($1, $2, 'TEST_HISTORICAL_ASSIGNMENT', 'PENDING_ACCEPT', $3, $4, $5, '历史指派校验')`,
      [randomUUID(), orderB.id, technicianA.id, admin.id, admin.name],
    );

    const technicianAList = await listWorkOrders(technicianA, { serialNo: prefix, pageSize: 100 });
    expect(technicianAList.total).toBe(2);
    expect(technicianAList.workOrders.map((order) => order.orderNo).sort()).toEqual(
      [orderA.orderNo, orderB.orderNo].sort(),
    );
    expect(technicianAList.workOrders.find((order) => order.orderNo === orderA.orderNo)).toMatchObject({
      status: "PENDING_ACCEPT",
      assignee: { id: technicianA.id, workerType: "INTERNAL" },
    });
    expect(technicianAList.workOrders.find((order) => order.orderNo === orderB.orderNo)).toMatchObject({
      assignee: { id: technicianB.id, workerType: "OUTSOURCED" },
    });

    const cannotExpandScope = await listWorkOrders(technicianA, {
      serialNo: prefix,
      assigneeId: technicianC.id,
    });
    expect(cannotExpandScope.total).toBe(0);
    expect(cannotExpandScope.workOrders).toEqual([]);

    const technicianBList = await listWorkOrders(technicianB, { serialNo: prefix });
    expect(technicianBList.workOrders.map((order) => order.orderNo)).toEqual([orderB.orderNo]);
    expect(technicianBList.workOrders[0].assignee).toMatchObject({
      id: technicianB.id,
      workerType: "OUTSOURCED",
    });
  });

  it("rejects warehouse staff from reading the full work-order list", async () => {
    const warehouse = await createActor("WAREHOUSE", { name: "列表库管" });
    await expectApiError(listWorkOrders(warehouse, {}), 403, "FORBIDDEN");
  });

  it("has indexes for common list filters and assignment-history scope", async () => {
    const result = await db.query(
      `SELECT indexname FROM pg_indexes
       WHERE schemaname = current_schema()
         AND tablename IN ('work_orders', 'work_order_events')`,
    );
    const indexes = result.rows.map((row) => row.indexname as string);
    expect(indexes).toEqual(expect.arrayContaining([
      "work_orders_status_created_at_idx",
      "work_orders_serial_no_snapshot_idx",
      "work_orders_serial_no_normalized_idx",
      "work_orders_order_type_created_at_idx",
      "work_orders_source_created_at_idx",
      "work_orders_assignee_id_created_at_idx",
      "work_orders_store_id_created_at_idx",
      "work_orders_priority_created_at_idx",
      "work_order_events_to_assignee_id_work_order_id_idx",
    ]));
  });
});

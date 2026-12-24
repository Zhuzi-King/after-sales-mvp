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
import { saveServiceRecord } from "../../src/modules/work-orders/service-record-service";
import {
  acceptWorkOrder,
  startWorkOrderService,
} from "../../src/modules/work-orders/technician-operation-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T36${randomUUID().slice(0, 8).toUpperCase()}`;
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
    [id, `service-record-test-${randomUUID()}`, name, role, workerType, status],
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
    contactPhone: "13800003600",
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

describe("differentiated service records", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await db.connect();
  });

  afterEach(async () => {
    const ids = [...workOrderIds];
    if (ids.length > 0) {
      await db.query("DELETE FROM service_records WHERE work_order_id = ANY($1::uuid[])", [ids]);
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

  it("saves and supplements a repair record, locks after review, and accepts rejection supplements", async () => {
    const admin = await createActor("ADMIN", { name: "记录管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "记录客服" });
    const techA = await createActor("TECHNICIAN", { name: "记录维修员甲" });
    const techB = await createActor("TECHNICIAN", { name: "记录维修员乙", workerType: "OUTSOURCED" });
    const warehouse = await createActor("WAREHOUSE", { name: "记录库管" });
    const base = await createBase(admin.id, "REPAIR");
    const order = await createOrder(admin, base, "REPAIR", "维修服务记录测试", new Date("2026-12-31T01:00:00.000Z"));

    const arrivedAt = new Date("2026-12-31T01:30:00.000Z");
    const started = await advanceToInService(order.id, techA, service, {
      dispatchedAt: new Date("2026-12-31T01:05:00.000Z"),
      acceptedAt: new Date("2026-12-31T01:10:00.000Z"),
      arrivedAt,
    });
    expect(started).toMatchObject({ status: "IN_SERVICE", version: 3, serviceRecord: null });

    const validRepair = {
      result: "COMPLETED",
      actualFault: "电源模块损坏",
      solution: "更换电源模块",
    };

    await expectApiError(
      saveServiceRecord(actorPayload(techB), order.id, { version: 3, ...validRepair }),
      403,
      "WORK_ORDER_OUT_OF_SCOPE",
    );
    await expectApiError(
      saveServiceRecord(actorPayload(admin), order.id, { version: 3, ...validRepair }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      saveServiceRecord(actorPayload(warehouse), order.id, { version: 3, ...validRepair }),
      403,
      "FORBIDDEN",
    );
    await expectApiError(
      saveServiceRecord(actorPayload(techA), order.id, {
        version: 3,
        result: "COMPLETED",
        actualFault: " ",
        solution: null,
        notes: "备注",
      }),
      400,
      "SERVICE_RECORD_INVALID",
      "实际故障",
    );
    await expectApiError(
      saveServiceRecord(actorPayload(techA), order.id, { version: 99, ...validRepair }),
      409,
      "WORK_ORDER_VERSION_CONFLICT",
    );

    const savedAt = new Date("2026-12-31T02:00:00.000Z");
    const saved = await saveServiceRecord(actorPayload(techA), order.id, {
      version: 3,
      result: "COMPLETED",
      actualFault: "  电源模块损坏  ",
      solution: "  更换电源模块  ",
      notes: "   ",
    }, savedAt);
    expect(saved).toMatchObject({
      status: "IN_SERVICE",
      version: 4,
      serviceRecord: {
        result: "COMPLETED",
        actualFault: "电源模块损坏",
        solution: "更换电源模块",
        notes: null,
        technicianId: techA.id,
        technician: { id: techA.id, name: techA.name },
        startedAt: arrivedAt.toISOString(),
        submittedAt: null,
        createdAt: savedAt.toISOString(),
        updatedAt: savedAt.toISOString(),
      },
    });
    const recordId = saved.serviceRecord!.id;

    await expectApiError(
      saveServiceRecord(actorPayload(techA), order.id, {
        version: 4,
        result: "NOT_COMPLETED",
        actualFault: "电源模块损坏",
        solution: "更换电源模块",
        notes: "   ",
      }),
      400,
      "SERVICE_RECORD_INVALID",
      "未完成原因和后续建议",
    );

    const updatedAt = new Date("2026-12-31T02:20:00.000Z");
    const supplemented = await saveServiceRecord(actorPayload(techA), order.id, {
      version: 4,
      result: "NOT_COMPLETED",
      actualFault: "电源模块损坏",
      solution: "更换电源模块",
      notes: "现场缺少备件，建议补发后再次上门",
    }, updatedAt);
    expect(supplemented).toMatchObject({
      version: 5,
      serviceRecord: {
        id: recordId,
        result: "NOT_COMPLETED",
        actualFault: "电源模块损坏",
        solution: "更换电源模块",
        notes: "现场缺少备件，建议补发后再次上门",
        startedAt: arrivedAt.toISOString(),
        submittedAt: null,
        updatedAt: updatedAt.toISOString(),
      },
    });
    const recordCount = await db.query(
      "SELECT count(*)::int AS count FROM service_records WHERE work_order_id = $1",
      [order.id],
    );
    expect(recordCount.rows[0].count).toBe(1);

    await db.query(
      `UPDATE work_orders
       SET status = 'PENDING_REVIEW'::"WorkOrderStatus", submitted_review_at = $2,
           version = version + 1, updated_at = $2
       WHERE id = $1`,
      [order.id, new Date("2026-12-31T02:30:00.000Z")],
    );
    await expectApiError(
      saveServiceRecord(actorPayload(techA), order.id, {
        version: 6,
        ...validRepair,
      }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );

    const rejectedAt = new Date("2026-12-31T02:40:00.000Z");
    await db.query(
      `UPDATE work_orders
       SET status = 'IN_SERVICE'::"WorkOrderStatus", review_note = $2,
           reviewed_by = $3, reviewed_at = $4, version = version + 1, updated_at = $4
       WHERE id = $1`,
      [order.id, "请补充处理说明", service.id, rejectedAt],
    );
    const rejectionSupplement = await saveServiceRecord(actorPayload(techA), order.id, {
      version: 7,
      result: "NOT_COMPLETED",
      actualFault: "电源模块损坏",
      solution: "更换电源模块",
      notes: "已补充说明，待备件到货后再次上门",
    }, new Date("2026-12-31T02:50:00.000Z"));
    expect(rejectionSupplement).toMatchObject({
      status: "IN_SERVICE",
      version: 8,
      reviewNote: "请补充处理说明",
      serviceRecord: {
        id: recordId,
        notes: "已补充说明，待备件到货后再次上门",
        startedAt: arrivedAt.toISOString(),
      },
    });

    await db.query(
      `UPDATE work_orders
       SET status = 'COMPLETED'::"WorkOrderStatus", completed_at = $2,
           version = version + 1, updated_at = $2
       WHERE id = $1`,
      [order.id, new Date("2026-12-31T03:00:00.000Z")],
    );
    await expectApiError(
      saveServiceRecord(actorPayload(techA), order.id, { version: 9, ...validRepair }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );

    const reassignedOrder = await createOrder(admin, base, "REPAIR", "改派只读服务记录测试", new Date("2026-12-31T04:00:00.000Z"));
    await dispatchWorkOrder(
      actorPayload(service),
      reassignedOrder.id,
      { version: 0, technicianId: techA.id },
      new Date("2026-12-31T04:05:00.000Z"),
    );
    await acceptWorkOrder(actorPayload(techA), reassignedOrder.id, { version: 1 }, new Date("2026-12-31T04:10:00.000Z"));
    const reassigned = await reassignWorkOrder(
      actorPayload(service),
      reassignedOrder.id,
      { version: 2, technicianId: techB.id, reason: "改派后验证服务记录只读" },
      new Date("2026-12-31T04:15:00.000Z"),
    );
    await expectApiError(
      saveServiceRecord(actorPayload(techA), reassignedOrder.id, { version: reassigned.version, ...validRepair }),
      403,
      "WORK_ORDER_READ_ONLY",
    );
    await expectApiError(
      saveServiceRecord(actorPayload(techB), reassignedOrder.id, { version: reassigned.version, ...validRepair }),
      409,
      "INVALID_WORK_ORDER_STATE",
    );
  });

  it("requires task notes for inspection and installation without repair fields", async () => {
    const admin = await createActor("ADMIN", { name: "任务记录管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "任务记录客服" });
    const technician = await createActor("TECHNICIAN", { name: "任务记录维修员" });
    const base = await createBase(admin.id, "TASKS");

    const inspection = await createOrder(admin, base, "INSPECTION", "巡检服务记录测试", new Date("2026-12-31T05:00:00.000Z"));
    await advanceToInService(inspection.id, technician, service, {
      dispatchedAt: new Date("2026-12-31T05:05:00.000Z"),
      acceptedAt: new Date("2026-12-31T05:10:00.000Z"),
      arrivedAt: new Date("2026-12-31T05:20:00.000Z"),
    });
    await expectApiError(
      saveServiceRecord(actorPayload(technician), inspection.id, {
        version: 3,
        result: "COMPLETED",
        notes: null,
      }),
      400,
      "SERVICE_RECORD_INVALID",
      "巡检结果",
    );
    await expectApiError(
      saveServiceRecord(actorPayload(technician), inspection.id, {
        version: 3,
        result: "COMPLETED",
        actualFault: "巡检不应填写实际故障",
        notes: "巡检完成",
      }),
      400,
      "SERVICE_RECORD_INVALID",
      "不适用实际故障与解决方案",
    );
    const inspectionSaved = await saveServiceRecord(actorPayload(technician), inspection.id, {
      version: 3,
      result: "COMPLETED",
      actualFault: null,
      solution: null,
      notes: " 巡检项目全部正常 ",
    }, new Date("2026-12-31T05:30:00.000Z"));
    expect(inspectionSaved).toMatchObject({
      version: 4,
      serviceRecord: {
        result: "COMPLETED",
        actualFault: null,
        solution: null,
        notes: "巡检项目全部正常",
        submittedAt: null,
      },
    });
    await expectApiError(
      saveServiceRecord(actorPayload(technician), inspection.id, {
        version: 4,
        result: "NOT_COMPLETED",
        notes: " ",
      }),
      400,
      "SERVICE_RECORD_INVALID",
      "未完成原因和后续建议",
    );
    const inspectionNotCompleted = await saveServiceRecord(actorPayload(technician), inspection.id, {
      version: 4,
      result: "NOT_COMPLETED",
      notes: "现场无法进入，需重新预约",
    }, new Date("2026-12-31T05:40:00.000Z"));
    expect(inspectionNotCompleted).toMatchObject({
      version: 5,
      serviceRecord: { result: "NOT_COMPLETED", notes: "现场无法进入，需重新预约" },
    });

    const installation = await createOrder(admin, base, "INSTALLATION", "安装服务记录测试", new Date("2026-12-31T06:00:00.000Z"));
    await advanceToInService(installation.id, technician, service, {
      dispatchedAt: new Date("2026-12-31T06:05:00.000Z"),
      acceptedAt: new Date("2026-12-31T06:10:00.000Z"),
      arrivedAt: new Date("2026-12-31T06:20:00.000Z"),
    });
    await expectApiError(
      saveServiceRecord(actorPayload(technician), installation.id, {
        version: 3,
        result: "COMPLETED",
      }),
      400,
      "SERVICE_RECORD_INVALID",
      "安装情况",
    );
    const installationSaved = await saveServiceRecord(actorPayload(technician), installation.id, {
      version: 3,
      result: "COMPLETED",
      notes: "设备安装完成并完成开机验收",
    }, new Date("2026-12-31T06:30:00.000Z"));
    expect(installationSaved).toMatchObject({
      version: 4,
      serviceRecord: {
        result: "COMPLETED",
        actualFault: null,
        solution: null,
        notes: "设备安装完成并完成开机验收",
      },
    });
  });
});

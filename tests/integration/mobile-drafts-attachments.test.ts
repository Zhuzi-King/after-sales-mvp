import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, HeadObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { UserRole, UserStatus, WorkerType } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import { getEnv } from "../../src/lib/env";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { openWorkOrderAttachment, uploadWorkOrderServiceAttachment } from "../../src/modules/attachments/work-order-attachment-service";
import {
  getWorkOrderAttachmentConfig,
  workOrderAttachmentUploadRateKey,
} from "../../src/modules/attachments/work-order-attachments";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice } from "../../src/modules/devices/service";
import { dispatchWorkOrder } from "../../src/modules/work-orders/dispatch-service";
import { createManualWorkOrder } from "../../src/modules/work-orders/manual-create-service";
import { getServiceRecordDraft, saveServiceRecordDraft } from "../../src/modules/work-orders/service-record-draft-service";
import { saveServiceRecord } from "../../src/modules/work-orders/service-record-service";
import {
  acceptWorkOrder,
  startWorkOrderService,
} from "../../src/modules/work-orders/technician-operation-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T37${randomUUID().slice(0, 8).toUpperCase()}`;
const workOrderIds = new Set<string>();
const actorIds: string[] = [];
let s3: S3Client;
let bucket: string;

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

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
    [id, `t37-test-${randomUUID()}`, name, role, workerType, status],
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
  suffix: string,
  now: Date,
) {
  const order = await createManualWorkOrder(actorPayload(actor), {
    idempotencyKey: randomUUID(),
    orderType,
    customerId: base.customer.id,
    storeId: base.store.id,
    deviceId: base.device.id,
    contactName: `${prefix}-联系人`,
    contactPhone: "13800003700",
    storeNameInput: `${prefix}-门店快照-${suffix}`,
    serviceAddress: `${prefix}-地址快照-${suffix}`,
    faultDescription: `${prefix}-任务-${suffix}`,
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
  await dispatchWorkOrder(actorPayload(service), orderId, { version: 0, technicianId: technician.id }, times.dispatchedAt);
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

async function listWorkOrderObjects(workOrderId: string) {
  const result = await s3.send(new ListObjectsV2Command({
    Bucket: bucket,
    Prefix: `work-orders/${workOrderId}/`,
  }));
  return result.Contents ?? [];
}

describe("mobile service drafts, idempotent save and private attachments", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    const env = getEnv();
    bucket = env.S3_BUCKET;
    s3 = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    });
    await db.connect();
  });

  afterEach(async () => {
    const ids = [...workOrderIds];
    if (ids.length > 0) {
      const rows = await db.query<{ storage_key: string }>(
        "SELECT storage_key FROM attachments WHERE work_order_id = ANY($1::uuid[])",
        [ids],
      );
      for (const row of rows.rows) {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: row.storage_key }));
      }
      await db.query("DELETE FROM service_records WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM attachments WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM work_order_events WHERE work_order_id = ANY($1::uuid[])", [ids]);
      await db.query("DELETE FROM work_orders WHERE id = ANY($1::uuid[])", [ids]);
      workOrderIds.clear();
    }
    if (actorIds.length > 0) {
      await db.query("DELETE FROM public_upload_rate_limits WHERE key_hash = ANY($1::text[])", [
        actorIds.map(workOrderAttachmentUploadRateKey),
      ]);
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
    s3?.destroy();
  });

  it("persists drafts with revision guards, restores them, and clears them after saving a record", async () => {
    const admin = await createActor("ADMIN", { name: "草稿管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "草稿客服" });
    const techA = await createActor("TECHNICIAN", { name: "草稿维修员甲" });
    const techB = await createActor("TECHNICIAN", { name: "草稿维修员乙", workerType: "OUTSOURCED" });
    const warehouse = await createActor("WAREHOUSE", { name: "草稿库管" });
    const base = await createBase(admin.id, "DRAFT");
    const order = await createOrder(admin, base, "REPAIR", "DRAFT", new Date("2026-12-31T01:00:00.000Z"));
    const started = await advanceToInService(order.id, techA, service, {
      dispatchedAt: new Date("2026-12-31T01:05:00.000Z"),
      acceptedAt: new Date("2026-12-31T01:10:00.000Z"),
      arrivedAt: new Date("2026-12-31T01:30:00.000Z"),
    });
    expect(started).toMatchObject({ status: "IN_SERVICE", version: 3 });

    expect(await getServiceRecordDraft(actorPayload(techA), order.id)).toBeNull();
    await expectApiError(saveServiceRecordDraft(actorPayload(techB), order.id, {
      clientRevision: 1,
      workOrderVersion: 3,
      result: null,
      actualFault: null,
      solution: null,
      notes: "越权草稿",
    }), 403, "WORK_ORDER_OUT_OF_SCOPE");
    await expectApiError(saveServiceRecordDraft(actorPayload(admin), order.id, {
      clientRevision: 1,
      workOrderVersion: 3,
      result: null,
      actualFault: null,
      solution: null,
      notes: "管理员不能写草稿",
    }), 403, "FORBIDDEN");
    await expectApiError(saveServiceRecordDraft(actorPayload(warehouse), order.id, {
      clientRevision: 1,
      workOrderVersion: 3,
      result: null,
      actualFault: null,
      solution: null,
      notes: "库管不能写草稿",
    }), 403, "FORBIDDEN");

    const first = await saveServiceRecordDraft(actorPayload(techA), order.id, {
      clientRevision: 1,
      workOrderVersion: 3,
      result: null,
      actualFault: " 已拆机检查 ",
      solution: null,
      notes: "等待配件确认",
    }, new Date("2026-12-31T02:00:00.000Z"));
    expect(first).toMatchObject({
      applied: true,
      draft: {
        result: null,
        actualFault: "已拆机检查",
        solution: null,
        notes: "等待配件确认",
        clientRevision: 1,
        workOrderVersion: 3,
      },
    });
    const restored = await getServiceRecordDraft(actorPayload(techA), order.id);
    expect(restored).toMatchObject({
      actualFault: "已拆机检查",
      notes: "等待配件确认",
      clientRevision: 1,
      workOrderVersion: 3,
    });
    expect(restored?.updatedAt).toBe("2026-12-31T02:00:00.000Z");

    const duplicate = await saveServiceRecordDraft(actorPayload(techA), order.id, {
      clientRevision: 1,
      workOrderVersion: 3,
      result: null,
      actualFault: "已拆机检查",
      solution: null,
      notes: "等待配件确认",
    }, new Date("2026-12-31T02:00:05.000Z"));
    expect(duplicate.applied).toBe(true);
    await expectApiError(saveServiceRecordDraft(actorPayload(techA), order.id, {
      clientRevision: 1,
      workOrderVersion: 3,
      result: null,
      actualFault: "不同内容",
      solution: null,
      notes: "同修订号不同内容",
    }), 409, "DRAFT_REVISION_CONFLICT");

    const second = await saveServiceRecordDraft(actorPayload(techA), order.id, {
      clientRevision: 2,
      workOrderVersion: 3,
      result: "COMPLETED",
      actualFault: "电源模块损坏",
      solution: "更换电源模块",
      notes: "已通电测试",
    }, new Date("2026-12-31T02:01:00.000Z"));
    expect(second).toMatchObject({
      applied: true,
      draft: { result: "COMPLETED", clientRevision: 2, notes: "已通电测试" },
    });

    const staleRetry = await saveServiceRecordDraft(actorPayload(techA), order.id, {
      clientRevision: 1,
      workOrderVersion: 3,
      result: null,
      actualFault: "旧内容",
      solution: null,
      notes: "弱网迟到重试",
    }, new Date("2026-12-31T02:01:05.000Z"));
    expect(staleRetry.applied).toBe(false);
    expect(staleRetry.draft).toMatchObject({ clientRevision: 2, result: "COMPLETED", notes: "已通电测试" });
    expect(await getServiceRecordDraft(actorPayload(techA), order.id)).toMatchObject({
      clientRevision: 2,
      notes: "已通电测试",
    });
    const draftRows = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM service_record_drafts WHERE work_order_id = $1",
      [order.id],
    );
    expect(draftRows.rows[0].count).toBe(1);
    const afterDraft = await db.query<{ version: number; status: string }>(
      "SELECT version, status FROM work_orders WHERE id = $1",
      [order.id],
    );
    expect(afterDraft.rows[0]).toEqual({ version: 3, status: "IN_SERVICE" });
    const recordCount = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM service_records WHERE work_order_id = $1",
      [order.id],
    );
    expect(recordCount.rows[0].count).toBe(0);

    await expectApiError(saveServiceRecordDraft(actorPayload(techA), order.id, {
      clientRevision: 3,
      workOrderVersion: 2,
      result: "COMPLETED",
      actualFault: "电源模块损坏",
      solution: "更换电源模块",
      notes: "旧版本写入",
    }), 409, "DRAFT_VERSION_CONFLICT");

    const saveKey = randomUUID();
    const saved = await saveServiceRecord(actorPayload(techA), order.id, {
      version: 3,
      result: "COMPLETED",
      actualFault: "电源模块损坏",
      solution: "更换电源模块",
      notes: "已通电测试",
      idempotencyKey: saveKey,
    }, new Date("2026-12-31T02:05:00.000Z"));
    expect(saved).toMatchObject({ status: "IN_SERVICE", version: 4 });
    expect(await getServiceRecordDraft(actorPayload(techA), order.id)).toBeNull();
    expect(await db.query("SELECT 1 FROM service_record_drafts WHERE work_order_id = $1", [order.id])).toHaveProperty("rowCount", 0);
  });

  it("does not create duplicate service records when the same idempotency key is retried or clicked concurrently", async () => {
    const admin = await createActor("ADMIN", { name: "幂等管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "幂等客服" });
    const tech = await createActor("TECHNICIAN", { name: "幂等维修员" });
    const base = await createBase(admin.id, "IDEMP");
    const orderA = await createOrder(admin, base, "REPAIR", "IDEMP-A", new Date("2026-12-31T03:00:00.000Z"));
    const orderB = await createOrder(admin, base, "REPAIR", "IDEMP-B", new Date("2026-12-31T03:00:00.000Z"));
    for (const order of [orderA, orderB]) {
      await advanceToInService(order.id, tech, service, {
        dispatchedAt: new Date("2026-12-31T03:05:00.000Z"),
        acceptedAt: new Date("2026-12-31T03:10:00.000Z"),
        arrivedAt: new Date("2026-12-31T03:20:00.000Z"),
      });
    }

    const key = randomUUID();
    const payload = {
      version: 3,
      result: "COMPLETED",
      actualFault: "扫码模块松动",
      solution: "重新固定并测试",
      notes: "测试通过",
      idempotencyKey: key,
    };
    const first = await saveServiceRecord(actorPayload(tech), orderA.id, payload, new Date("2026-12-31T04:00:00.000Z"));
    expect(first).toMatchObject({ version: 4, status: "IN_SERVICE" });
    const retried = await saveServiceRecord(actorPayload(tech), orderA.id, payload, new Date("2026-12-31T04:01:00.000Z"));
    expect(retried.version).toBe(4);
    expect(retried.serviceRecord?.solution).toBe("重新固定并测试");
    expect(await db.query(
      "SELECT count(*)::int AS count FROM service_records WHERE work_order_id = $1",
      [orderA.id],
    )).toHaveProperty("rows", [{ count: 1 }]);
    expect(await db.query(
      "SELECT count(*)::int AS count FROM service_record_write_requests WHERE work_order_id = $1",
      [orderA.id],
    )).toHaveProperty("rows", [{ count: 1 }]);

    await expectApiError(saveServiceRecord(actorPayload(tech), orderA.id, {
      ...payload,
      notes: "用同一个幂等键提交不同内容",
    }), 409, "IDEMPOTENCY_KEY_CONFLICT");

    const concurrentKey = randomUUID();
    const concurrentPayload = {
      version: 3,
      result: "NOT_COMPLETED",
      actualFault: "主板故障",
      solution: "已做临时处理",
      notes: "需返厂维修",
      idempotencyKey: concurrentKey,
    };
    const [left, right] = await Promise.all([
      saveServiceRecord(actorPayload(tech), orderB.id, concurrentPayload, new Date("2026-12-31T04:05:00.000Z")),
      saveServiceRecord(actorPayload(tech), orderB.id, concurrentPayload, new Date("2026-12-31T04:05:00.000Z")),
    ]);
    expect(left.version).toBe(4);
    expect(right.version).toBe(4);
    expect(await db.query(
      "SELECT count(*)::int AS count FROM service_records WHERE work_order_id = $1",
      [orderB.id],
    )).toHaveProperty("rows", [{ count: 1 }]);
    expect(await db.query(
      "SELECT count(*)::int AS count FROM service_record_write_requests WHERE work_order_id = $1",
      [orderB.id],
    )).toHaveProperty("rows", [{ count: 1 }]);
  });

  it("uploads service photos privately with idempotent retry, validation, limits and permission-checked reads", async () => {
    const admin = await createActor("ADMIN", { name: "附件管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "附件客服" });
    const techA = await createActor("TECHNICIAN", { name: "附件维修员甲" });
    const techB = await createActor("TECHNICIAN", { name: "附件维修员乙", workerType: "OUTSOURCED" });
    const techC = await createActor("TECHNICIAN", { name: "附件维修员丙" });
    const warehouse = await createActor("WAREHOUSE", { name: "附件库管" });
    const base = await createBase(admin.id, "ATTACH");
    const order = await createOrder(admin, base, "REPAIR", "ATTACH", new Date("2026-12-31T05:00:00.000Z"));
    const otherOrder = await createOrder(admin, base, "REPAIR", "ATTACH-OTHER", new Date("2026-12-31T05:00:00.000Z"));

    await dispatchWorkOrder(actorPayload(service), order.id, { version: 0, technicianId: techA.id }, new Date("2026-12-31T05:05:00.000Z"));

    const png = () => new File([PNG_1X1], "../../现场照片.png", { type: "image/png" });
    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(techA), order.id, {
      file: png(),
      idempotencyKey: randomUUID(),
    }), 409, "INVALID_WORK_ORDER_STATE");
    await acceptWorkOrder(actorPayload(techA), order.id, { version: 1 }, new Date("2026-12-31T05:10:00.000Z"));
    await startWorkOrderService(actorPayload(techA), order.id, { version: 2 }, new Date("2026-12-31T05:20:00.000Z"));

    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(admin), order.id, {
      file: png(),
      idempotencyKey: randomUUID(),
    }), 403, "FORBIDDEN");
    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(warehouse), order.id, {
      file: png(),
      idempotencyKey: randomUUID(),
    }), 403, "FORBIDDEN");
    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(techC), order.id, {
      file: png(),
      idempotencyKey: randomUUID(),
    }), 403, "WORK_ORDER_OUT_OF_SCOPE");
    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(techB), order.id, {
      file: png(),
      idempotencyKey: randomUUID(),
    }), 403, "WORK_ORDER_OUT_OF_SCOPE");
    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(techA), randomUUID(), {
      file: png(),
      idempotencyKey: randomUUID(),
    }), 404, "WORK_ORDER_NOT_FOUND");

    const fake = new File([Buffer.from("this is not a real png")], "伪造.png", { type: "image/png" });
    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(techA), order.id, {
      file: fake,
      idempotencyKey: randomUUID(),
    }), 400, "UNSUPPORTED_FILE_TYPE");
    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(techA), order.id, {
      file: new File([], "empty.png", { type: "image/png" }),
      idempotencyKey: randomUUID(),
    }), 400, "EMPTY_FILE");
    const maxBytes = getWorkOrderAttachmentConfig().maxFileBytes;
    const oversized = Buffer.alloc(maxBytes + 1);
    PNG_1X1.copy(oversized);
    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(techA), order.id, {
      file: new File([oversized], "too-large.png", { type: "image/png" }),
      idempotencyKey: randomUUID(),
    }), 413, "FILE_TOO_LARGE");
    expect(await db.query("SELECT 1 FROM attachments WHERE work_order_id = $1", [order.id])).toHaveProperty("rowCount", 0);
    expect(await listWorkOrderObjects(order.id)).toHaveLength(0);

    const uploadKey = randomUUID();
    const uploaded = await uploadWorkOrderServiceAttachment(actorPayload(techA), order.id, {
      file: png(),
      idempotencyKey: uploadKey,
    }, new Date("2026-12-31T06:00:00.000Z"));
    expect(uploaded.created).toBe(true);
    expect(uploaded.attachment).toMatchObject({
      category: "SERVICE",
      originalName: "现场照片.png",
      mimeType: "image/png",
      sizeBytes: PNG_1X1.length,
      uploadedBy: techA.id,
      uploader: { id: techA.id, name: techA.name, role: "TECHNICIAN" },
    });
    const storedRows = await db.query<{ storage_key: string; upload_key: string }>(
      "SELECT storage_key, upload_key FROM attachments WHERE id = $1",
      [uploaded.attachment.id],
    );
    expect(storedRows.rows[0]).toMatchObject({
      upload_key: uploadKey,
      storage_key: expect.stringMatching(new RegExp(`^work-orders/${order.id}/service/2026/12/[0-9a-f-]{36}\\.png$`)),
    });
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: storedRows.rows[0].storage_key }));
    expect(head.ContentType).toBe("image/png");
    expect(head.ContentLength).toBe(PNG_1X1.length);

    const duplicate = await uploadWorkOrderServiceAttachment(actorPayload(techA), order.id, {
      file: png(),
      idempotencyKey: uploadKey,
    }, new Date("2026-12-31T06:00:05.000Z"));
    expect(duplicate.created).toBe(false);
    expect(duplicate.attachment.id).toBe(uploaded.attachment.id);
    expect(await listWorkOrderObjects(order.id)).toHaveLength(1);
    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(techA), order.id, {
      file: new File([PNG_1X1], "不同名称.png", { type: "image/png" }),
      idempotencyKey: uploadKey,
    }), 409, "IDEMPOTENCY_KEY_CONFLICT");

    const concurrentKey = randomUUID();
    const concurrent = await Promise.all([
      uploadWorkOrderServiceAttachment(actorPayload(techA), order.id, { file: png(), idempotencyKey: concurrentKey }),
      uploadWorkOrderServiceAttachment(actorPayload(techA), order.id, { file: png(), idempotencyKey: concurrentKey }),
    ]);
    expect(new Set(concurrent.map((result) => result.attachment.id)).size).toBe(1);
    expect(concurrent.map((result) => result.created).sort()).toEqual([false, true]);
    expect(await listWorkOrderObjects(order.id)).toHaveLength(2);

    const fileRead = await openWorkOrderAttachment(actorPayload(techA), order.id, uploaded.attachment.id);
    expect(fileRead.attachment).toMatchObject({ originalName: "现场照片.png", mimeType: "image/png" });
    const bytes = Buffer.from(await new Response(fileRead.body).arrayBuffer());
    expect(bytes.equals(PNG_1X1)).toBe(true);
    for (const reader of [admin, service]) {
      const readByBackend = await openWorkOrderAttachment(actorPayload(reader), order.id, uploaded.attachment.id);
      expect(Buffer.from(await new Response(readByBackend.body).arrayBuffer()).equals(PNG_1X1)).toBe(true);
    }
    await expectApiError(openWorkOrderAttachment(actorPayload(techB), order.id, uploaded.attachment.id), 403, "WORK_ORDER_OUT_OF_SCOPE");
    await expectApiError(openWorkOrderAttachment(actorPayload(techC), order.id, uploaded.attachment.id), 403, "WORK_ORDER_OUT_OF_SCOPE");
    await expectApiError(openWorkOrderAttachment(actorPayload(warehouse), order.id, uploaded.attachment.id), 403, "FORBIDDEN");
    await expectApiError(openWorkOrderAttachment(actorPayload(admin), otherOrder.id, uploaded.attachment.id), 404, "ATTACHMENT_NOT_FOUND");
    await expectApiError(openWorkOrderAttachment(actorPayload(admin), randomUUID(), uploaded.attachment.id), 404, "WORK_ORDER_NOT_FOUND");

    const partOnlyId = randomUUID();
    await db.query(
      `INSERT INTO attachments (id, work_order_id, part_id, category, storage_key, original_name, mime_type, size_bytes, created_at)
       VALUES ($1, NULL, $2, 'PART_IMAGE', $3, 'part.png', 'image/png', 10, CURRENT_TIMESTAMP)`,
      [partOnlyId, randomUUID(), `test-part-only/${partOnlyId}.png`],
    );
    await expectApiError(openWorkOrderAttachment(actorPayload(admin), order.id, partOnlyId), 404, "ATTACHMENT_NOT_FOUND");
    await db.query("DELETE FROM attachments WHERE id = $1", [partOnlyId]);

    const missingObjectId = randomUUID();
    await db.query(
      `INSERT INTO attachments (id, work_order_id, category, storage_key, original_name, mime_type, size_bytes, created_at)
       VALUES ($1, $2, 'SERVICE', $3, 'missing.png', 'image/png', 10, CURRENT_TIMESTAMP)`,
      [missingObjectId, order.id, `test-missing/${missingObjectId}.png`],
    );
    await expectApiError(openWorkOrderAttachment(actorPayload(admin), order.id, missingObjectId), 502, "ATTACHMENT_STORAGE_UNAVAILABLE");
  });

  it("enforces the per-order attachment count limit without leaving orphan objects", async () => {
    const admin = await createActor("ADMIN", { name: "数量管理员" });
    const service = await createActor("CUSTOMER_SERVICE", { name: "数量客服" });
    const tech = await createActor("TECHNICIAN", { name: "数量维修员" });
    const base = await createBase(admin.id, "LIMIT");
    const order = await createOrder(admin, base, "INSPECTION", "LIMIT", new Date("2026-12-31T07:00:00.000Z"));
    await advanceToInService(order.id, tech, service, {
      dispatchedAt: new Date("2026-12-31T07:05:00.000Z"),
      acceptedAt: new Date("2026-12-31T07:10:00.000Z"),
      arrivedAt: new Date("2026-12-31T07:20:00.000Z"),
    });
    const max = getWorkOrderAttachmentConfig().maxPerOrder;
    for (let index = 0; index < max; index += 1) {
      const result = await uploadWorkOrderServiceAttachment(actorPayload(tech), order.id, {
        file: new File([PNG_1X1], `巡检照片-${index + 1}.png`, { type: "image/png" }),
        idempotencyKey: randomUUID(),
      });
      expect(result.created).toBe(true);
    }
    await expectApiError(uploadWorkOrderServiceAttachment(actorPayload(tech), order.id, {
      file: new File([PNG_1X1], "巡检照片-超出.png", { type: "image/png" }),
      idempotencyKey: randomUUID(),
    }), 400, "TOO_MANY_ATTACHMENTS");
    expect(await db.query(
      "SELECT count(*)::int AS count FROM attachments WHERE work_order_id = $1",
      [order.id],
    )).toHaveProperty("rows", [{ count: max }]);
    expect(await listWorkOrderObjects(order.id)).toHaveLength(max);
  });
});

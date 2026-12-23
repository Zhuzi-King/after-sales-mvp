import { randomUUID } from "node:crypto";
import { DeleteObjectCommand, HeadObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getEnv } from "../../src/lib/env";
import { getPublicUploadConfig } from "../../src/modules/attachments/public-upload-config";
import {
  hashUploadToken,
  publicReportSubmissionRateKey,
} from "../../src/modules/attachments/public-upload-security";
import {
  enforcePublicReportSubmissionRateLimit,
  uploadPublicReportPhotos,
} from "../../src/modules/attachments/public-upload-service";
import { createCustomer, createStore } from "../../src/modules/customers/service";
import { createDevice, updateDevice } from "../../src/modules/devices/service";
import { createPublicRepairOrder } from "../../src/modules/work-orders/public-report-service";

const db = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T2E${randomUUID().slice(0, 8).toUpperCase()}`;
let s3: S3Client;
let bucket: string;

const workOrderIds = new Set<string>();
const actorIds: string[] = [];
const uploadTokenHashes = new Set<string>();
const directAttachmentIds: string[] = [];
const rateKeys = new Set<string>();

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function trackOrder(result: { workOrderId: string }) {
  workOrderIds.add(result.workOrderId);
}

function trackUploads(payload: { uploads: Array<{ uploadToken: string }> }) {
  for (const upload of payload.uploads) uploadTokenHashes.add(hashUploadToken(upload.uploadToken));
  return payload;
}

function makeInput(overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: randomUUID(),
    contactName: "报修测试联系人",
    contactPhone: "13800000000",
    storeName: `${prefix}-客户填写门店`,
    serviceAddress: `${prefix}-客户填写服务地址`,
    serialNo: `${prefix}-SN-DEFAULT`,
    productSeries: "客户填写系列",
    faultDescription: "扫码后屏幕不亮，已重启仍无效",
    expectedVisitAt: null,
    ...overrides,
  };
}

async function createActor() {
  const id = randomUUID();
  await db.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, updated_at)
     VALUES ($1, $2, 'test-hash', '匿名报修测试员', 'ADMIN', NULL, 'ACTIVE', 0, CURRENT_TIMESTAMP)`,
    [id, `report-test-${randomUUID()}`],
  );
  actorIds.push(id);
  return id;
}

async function createBase(actorId: string, suffix: string) {
  const customer = await createCustomer(actorId, {
    customerCode: `${prefix}-CUST-${suffix}`,
    name: `${prefix}-报修测试客户-${suffix}`,
  });
  const store = await createStore(actorId, {
    customerId: customer.id,
    storeCode: `${prefix}-STORE-${suffix}`,
    name: `${prefix}-报修测试门店-${suffix}`,
    address: `${prefix}-档案地址-${suffix}`,
  });
  return { customer, store };
}

async function masterCounts() {
  const result = await db.query<{ customers: number; stores: number; devices: number }>(
    `SELECT
       (SELECT count(*) FROM customers WHERE customer_code LIKE $1 OR name ILIKE $1)::int AS customers,
       (SELECT count(*) FROM stores WHERE store_code LIKE $1 OR name ILIKE $1)::int AS stores,
       (SELECT count(*) FROM devices WHERE device_code LIKE $1 OR serial_no ILIKE $1)::int AS devices`,
    [`${prefix}%`],
  );
  return result.rows[0];
}

describe("anonymous public repair order creation", () => {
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
    const orderIds = [...workOrderIds];
    if (orderIds.length > 0) {
      await db.query("DELETE FROM attachments WHERE work_order_id = ANY($1::uuid[])", [orderIds]);
      await db.query("DELETE FROM work_order_events WHERE work_order_id = ANY($1::uuid[])", [orderIds]);
      await db.query("DELETE FROM work_orders WHERE id = ANY($1::uuid[])", [orderIds]);
      workOrderIds.clear();
    }
    if (directAttachmentIds.length > 0) {
      await db.query("DELETE FROM attachments WHERE id = ANY($1::uuid[])", [directAttachmentIds]);
      directAttachmentIds.length = 0;
    }
    if (uploadTokenHashes.size > 0) {
      const hashes = [...uploadTokenHashes];
      const rows = await db.query<{ storage_key: string }>(
        "SELECT storage_key FROM public_attachment_uploads WHERE token_hash = ANY($1::text[])",
        [hashes],
      );
      for (const row of rows.rows) {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: row.storage_key }));
      }
      await db.query("DELETE FROM public_attachment_uploads WHERE token_hash = ANY($1::text[])", [hashes]);
      uploadTokenHashes.clear();
    }
    if (rateKeys.size > 0) {
      await db.query("DELETE FROM public_upload_rate_limits WHERE key_hash = ANY($1::text[])", [[...rateKeys]]);
      rateKeys.clear();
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
    s3?.destroy();
  });

  it("creates an unmatched anonymous order as PENDING_CONFIRM without writing master data", async () => {
    const now = new Date("2026-12-23T10:00:00.000Z");
    const before = await masterCounts();
    const rawSerial = `  t2e-${prefix.toLowerCase()}-unmatched-sn  `;
    const input = makeInput({
      serialNo: rawSerial,
      productSeries: "  客户填写系列  ",
      expectedVisitAt: "2026-12-24T09:30",
    });

    const result = await createPublicRepairOrder(input, now);
    trackOrder(result);
    expect(result.created).toBe(true);
    expect(result.orderNo).toMatch(/^WO-20261223-[A-Z0-9]{6}$/);

    const rowResult = await db.query<{
      order_no: string;
      order_type: string;
      source: string;
      idempotency_key: string;
      creator_type: string;
      created_by: string | null;
      creator_name_snapshot: string;
      customer_id: string | null;
      store_id: string | null;
      device_id: string | null;
      store_name_input: string;
      serial_no_snapshot: string;
      product_series: string | null;
      product_model: string | null;
      status: string;
      priority: string;
      service_type: string | null;
      handling_method: string | null;
      fee_amount: string | null;
      expected_visit_at: Date | null;
      version: number;
    }>("SELECT * FROM work_orders WHERE id = $1", [result.workOrderId]);
    expect(rowResult.rows[0]).toMatchObject({
      order_no: result.orderNo,
      order_type: "REPAIR",
      source: "CUSTOMER_QR",
      idempotency_key: input.idempotencyKey,
      creator_type: "CUSTOMER",
      created_by: null,
      creator_name_snapshot: "客户自助",
      customer_id: null,
      store_id: null,
      device_id: null,
      store_name_input: input.storeName,
      serial_no_snapshot: rawSerial.trim(),
      product_series: "客户填写系列",
      product_model: null,
      status: "PENDING_CONFIRM",
      priority: "NORMAL",
      service_type: null,
      handling_method: null,
      fee_amount: null,
      version: 0,
    });
    expect(rowResult.rows[0].expected_visit_at?.toISOString()).toBe("2026-12-24T01:30:00.000Z");

    const event = await db.query<{
      action: string;
      from_status: string | null;
      to_status: string;
      actor_id: string | null;
      actor_name_snapshot: string;
      from_assignee_id: string | null;
      to_assignee_id: string | null;
    }>(
      `SELECT action, from_status, to_status, actor_id, actor_name_snapshot, from_assignee_id, to_assignee_id
       FROM work_order_events WHERE work_order_id = $1`,
      [result.workOrderId],
    );
    expect(event.rows).toEqual([{
      action: "CUSTOMER_SUBMIT",
      from_status: null,
      to_status: "PENDING_CONFIRM",
      actor_id: null,
      actor_name_snapshot: "客户自助",
      from_assignee_id: null,
      to_assignee_id: null,
    }]);
    expect(await masterCounts()).toEqual(before);
  });

  it("matches only active devices by normalized SN while keeping submitted snapshots", async () => {
    const actorId = await createActor();
    const { customer, store } = await createBase(actorId, "MATCH");
    const device = await createDevice(actorId, {
      storeId: store.id,
      deviceCode: `${prefix}-DEV-MATCH`,
      serialNo: `${prefix}-MATCH-SN`,
      productSeries: "档案产品系列",
      model: "档案型号",
    });
    const retired = await createDevice(actorId, {
      storeId: store.id,
      deviceCode: `${prefix}-DEV-RETIRED`,
      serialNo: `${prefix}-RETIRED-SN`,
      productSeries: "停用系列",
      model: "停用型号",
    });
    await updateDevice(actorId, retired.id, { status: "RETIRED" });

    const matchedInput = makeInput({
      serialNo: `  ${(`${prefix}-match-sn`).toLowerCase()}  `,
      productSeries: "客户填写系列",
      storeName: `${prefix}-客户门店原文`,
      serviceAddress: `${prefix}-客户地址原文`,
    });
    const matched = await createPublicRepairOrder(matchedInput);
    trackOrder(matched);
    const matchedRow = await db.query<{
      customer_id: string | null;
      store_id: string | null;
      device_id: string | null;
      serial_no_snapshot: string;
      product_series: string | null;
      product_model: string | null;
      store_name_input: string;
      service_address: string;
    }>(
      `SELECT customer_id, store_id, device_id, serial_no_snapshot, product_series, product_model,
              store_name_input, service_address
       FROM work_orders WHERE id = $1`,
      [matched.workOrderId],
    );
    expect(matchedRow.rows[0]).toEqual({
      customer_id: customer.id,
      store_id: store.id,
      device_id: device.id,
      serial_no_snapshot: (`${prefix}-match-sn`).toLowerCase(),
      product_series: "档案产品系列",
      product_model: "档案型号",
      store_name_input: matchedInput.storeName,
      service_address: matchedInput.serviceAddress,
    });

    const unmatchedRetired = await createPublicRepairOrder(makeInput({
      serialNo: `${prefix}-retired-sn`,
      productSeries: "客户填写退用系列",
    }));
    trackOrder(unmatchedRetired);
    const retiredRow = await db.query<{
      customer_id: string | null;
      store_id: string | null;
      device_id: string | null;
      product_series: string | null;
      product_model: string | null;
    }>(
      `SELECT customer_id, store_id, device_id, product_series, product_model
       FROM work_orders WHERE id = $1`,
      [unmatchedRetired.workOrderId],
    );
    expect(retiredRow.rows[0]).toEqual({
      customer_id: null,
      store_id: null,
      device_id: null,
      product_series: "客户填写退用系列",
      product_model: null,
    });

    const deviceAfter = await db.query(
      "SELECT product_series, model, status, store_id FROM devices WHERE id = $1",
      [device.id],
    );
    expect(deviceAfter.rows[0]).toEqual({
      product_series: "档案产品系列",
      model: "档案型号",
      status: "ACTIVE",
      store_id: store.id,
    });
  });

  it("returns the first work order for sequential and concurrent duplicate submissions", async () => {
    const now = new Date("2026-12-23T11:00:00.000Z");
    const input = makeInput({ serialNo: `${prefix}-IDEMPOTENT-SN` });
    const first = await createPublicRepairOrder(input, now);
    trackOrder(first);
    const second = await createPublicRepairOrder({ ...input }, now);
    trackOrder(second);
    expect(first.created).toBe(true);
    expect(second).toEqual({ workOrderId: first.workOrderId, orderNo: first.orderNo, created: false });

    const concurrentInput = makeInput({ serialNo: `${prefix}-CONCURRENT-SN` });
    const concurrent = await Promise.all([
      createPublicRepairOrder(concurrentInput, now),
      createPublicRepairOrder(concurrentInput, now),
    ]);
    concurrent.forEach(trackOrder);
    expect(concurrent[0].orderNo).toBe(concurrent[1].orderNo);
    expect(concurrent[0].workOrderId).toBe(concurrent[1].workOrderId);
    expect(concurrent.filter((result) => result.created)).toHaveLength(1);

    const counts = await db.query<{ key_count: number; order_count: number; event_count: number }>(
      `SELECT
         (SELECT count(*) FROM work_orders WHERE idempotency_key = $1)::int AS key_count,
         (SELECT count(*) FROM work_orders WHERE id = $2)::int AS order_count,
         (SELECT count(*) FROM work_order_events WHERE work_order_id = $2)::int AS event_count`,
      [concurrentInput.idempotencyKey, concurrent[0].workOrderId],
    );
    expect(counts.rows[0]).toEqual({ key_count: 1, order_count: 1, event_count: 1 });

    const separate = await createPublicRepairOrder({ ...input, idempotencyKey: randomUUID() }, now);
    trackOrder(separate);
    expect(separate.created).toBe(true);
    expect(separate.orderNo).not.toBe(first.orderNo);
    expect(separate.workOrderId).not.toBe(first.workOrderId);
  });

  it("binds uploaded photos to the order and consumes each upload token once", async () => {
    const now = new Date();
    const upload = trackUploads(await uploadPublicReportPhotos(
      [new File([PNG_1X1], "现场照片.png", { type: "image/png" })],
      getPublicUploadConfig(),
      now,
    ));
    const uploadToken = upload.uploads[0].uploadToken;
    const input = makeInput({
      serialNo: `${prefix}-PHOTO-SN`,
      uploadTokens: [uploadToken],
    });

    const result = await createPublicRepairOrder(input, now);
    trackOrder(result);
    expect(result.created).toBe(true);

    const attachment = await db.query<{
      work_order_id: string | null;
      part_id: string | null;
      category: string;
      storage_key: string;
      original_name: string;
      mime_type: string;
      size_bytes: number;
      uploaded_by: string | null;
    }>("SELECT * FROM attachments WHERE work_order_id = $1", [result.workOrderId]);
    expect(attachment.rows).toHaveLength(1);
    expect(attachment.rows[0]).toMatchObject({
      work_order_id: result.workOrderId,
      part_id: null,
      category: "REPORT",
      original_name: "现场照片.png",
      mime_type: "image/png",
      size_bytes: PNG_1X1.length,
      uploaded_by: null,
    });
    const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: attachment.rows[0].storage_key }));
    expect(head.ContentType).toBe("image/png");
    expect(head.ContentLength).toBe(PNG_1X1.length);
    const staging = await db.query<{ storage_key: string; status: string; consumed_at: Date | null }>(
      "SELECT storage_key, status, consumed_at FROM public_attachment_uploads WHERE token_hash = $1",
      [hashUploadToken(uploadToken)],
    );
    expect(staging.rows[0].storage_key).toBe(attachment.rows[0].storage_key);
    expect(staging.rows[0].status).toBe("CONSUMED");
    expect(staging.rows[0].consumed_at).not.toBeNull();

    const repeated = await createPublicRepairOrder({ ...input }, now);
    trackOrder(repeated);
    expect(repeated).toEqual({ workOrderId: result.workOrderId, orderNo: result.orderNo, created: false });
    const attachmentCount = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM attachments WHERE work_order_id = $1",
      [result.workOrderId],
    );
    expect(attachmentCount.rows[0].count).toBe(1);

    const reuseKey = randomUUID();
    await expect(createPublicRepairOrder({ ...input, idempotencyKey: reuseKey }, now))
      .rejects.toMatchObject({ status: 400, code: "INVALID_UPLOAD_TOKEN" });
    const reusedOrder = await db.query("SELECT id FROM work_orders WHERE idempotency_key = $1", [reuseKey]);
    expect(reusedOrder.rows).toHaveLength(0);

    await expect(createPublicRepairOrder(makeInput({
      serialNo: `${prefix}-FAKE-TOKEN-SN`,
      uploadTokens: ["B".repeat(43)],
    }), now)).rejects.toMatchObject({ status: 400, code: "INVALID_UPLOAD_TOKEN" });

    const expiredUpload = trackUploads(await uploadPublicReportPhotos(
      [new File([PNG_1X1], "过期照片.png", { type: "image/png" })],
      getPublicUploadConfig(),
      new Date(now.getTime() - 48 * 60 * 60 * 1000),
    ));
    await expect(createPublicRepairOrder(makeInput({
      serialNo: `${prefix}-EXPIRED-TOKEN-SN`,
      uploadTokens: [expiredUpload.uploads[0].uploadToken],
    }), now)).rejects.toMatchObject({ status: 400, code: "INVALID_UPLOAD_TOKEN" });
  });

  it("enforces attachment ownership/uniqueness constraints and submission rate limiting", async () => {
    const order = await createPublicRepairOrder(makeInput({ serialNo: `${prefix}-CONSTRAINT-SN` }));
    trackOrder(order);

    await expect(db.query(
      `INSERT INTO attachments (id, work_order_id, part_id, category, storage_key, original_name, mime_type, size_bytes)
       VALUES ($1, NULL, NULL, 'REPORT', $2, 'x.png', 'image/png', 10)`,
      [randomUUID(), `${prefix}-no-owner`],
    )).rejects.toMatchObject({ code: "23514" });

    await expect(db.query(
      `INSERT INTO attachments (id, work_order_id, part_id, category, storage_key, original_name, mime_type, size_bytes)
       VALUES ($1, $2, $3, 'REPORT', $4, 'x.png', 'image/png', 10)`,
      [randomUUID(), order.workOrderId, randomUUID(), `${prefix}-two-owners`],
    )).rejects.toMatchObject({ code: "23514" });

    await expect(db.query(
      `INSERT INTO attachments (id, work_order_id, part_id, category, storage_key, original_name, mime_type, size_bytes)
       VALUES ($1, $2, NULL, 'PART_IMAGE', $3, 'x.png', 'image/png', 10)`,
      [randomUUID(), order.workOrderId, `${prefix}-part-image-on-order`],
    )).rejects.toMatchObject({ code: "23514" });

    const partId = randomUUID();
    const partImageId = randomUUID();
    await db.query(
      `INSERT INTO attachments (id, work_order_id, part_id, category, storage_key, original_name, mime_type, size_bytes)
       VALUES ($1, NULL, $2, 'PART_IMAGE', $3, 'part.png', 'image/png', 10)`,
      [partImageId, partId, `${prefix}-part-image-1`],
    );
    directAttachmentIds.push(partImageId);
    await expect(db.query(
      `INSERT INTO attachments (id, work_order_id, part_id, category, storage_key, original_name, mime_type, size_bytes)
       VALUES ($1, NULL, $2, 'PART_IMAGE', $3, 'part2.png', 'image/png', 10)`,
      [randomUUID(), partId, `${prefix}-part-image-2`],
    )).rejects.toMatchObject({ code: "23505" });

    const ip = "198.51.100.55";
    const rateKey = publicReportSubmissionRateKey(ip);
    rateKeys.add(rateKey);
    const config = getPublicUploadConfig();
    await db.query(
      `INSERT INTO public_upload_rate_limits (key_hash, window_started_at, request_count, updated_at)
       VALUES ($1, CURRENT_TIMESTAMP, $2, CURRENT_TIMESTAMP)`,
      [rateKey, config.rateMaxRequests],
    );
    let caught: unknown;
    try {
      await enforcePublicReportSubmissionRateLimit({
        get: (name: string) => (name.toLowerCase() === "x-real-ip" ? ip : null),
      }, config, new Date());
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ status: 429, code: "RATE_LIMITED" });
    expect(Number((caught as { headers?: Record<string, string> }).headers?.["Retry-After"])).toBeGreaterThan(0);
  });
});

import {
  DeleteObjectCommand,
  GetBucketAclCommand,
  GetPublicAccessBlockCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import * as publicUploadRoute from "../../src/app/api/v1/public/report/attachments/route";
import { getEnv } from "../../src/lib/env";
import { getPublicUploadConfig } from "../../src/modules/attachments/public-upload-config";
import {
  hashUploadToken,
  publicUploadRateKey,
} from "../../src/modules/attachments/public-upload-security";

const db = new Client({ connectionString: process.env.DATABASE_URL });
let s3: S3Client;
let bucket: string;
let endpoint: string;

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);
const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x00, 0x00, 0x00, 0x00,
  0xff, 0xd9,
]);
const WEBP_BYTES = (() => {
  const chunk = Uint8Array.from([
    0x56, 0x50, 0x38, 0x20,
    0x0a, 0x00, 0x00, 0x00,
    0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08, 0x09, 0x0a,
  ]);
  const bytes = Buffer.alloc(12 + chunk.length);
  bytes.write("RIFF", 0, "ascii");
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write("WEBP", 8, "ascii");
  bytes.set(chunk, 12);
  return bytes;
})();

const usedTokenHashes = new Set<string>();
const usedRateIps = new Set<string>();

function buildRequest(files: File[], ip = "198.51.100.10", field = "photos") {
  usedRateIps.add(ip);
  const formData = new FormData();
  for (const file of files) formData.append(field, file);
  return new Request("http://localhost/api/v1/public/report/attachments", {
    method: "POST",
    headers: { "x-real-ip": ip },
    body: formData,
  });
}

async function callUpload(request: Request) {
  return publicUploadRoute.POST(request, undefined);
}

async function listStagingKeys() {
  const keys: string[] = [];
  let continuationToken: string | undefined;
  do {
    const result = await s3.send(new ListObjectsV2Command({
      Bucket: bucket,
      Prefix: "public-report/staging/",
      ContinuationToken: continuationToken,
    }));
    for (const item of result.Contents ?? []) {
      if (item.Key) keys.push(item.Key);
    }
    continuationToken = result.IsTruncated ? result.NextContinuationToken : undefined;
  } while (continuationToken);
  return keys;
}

async function readError(response: Response) {
  return response.json() as Promise<{ error: { code: string; message: string } }>;
}

describe("public report attachment upload", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    const env = getEnv();
    bucket = env.S3_BUCKET;
    endpoint = env.S3_ENDPOINT;
    s3 = new S3Client({
      endpoint: env.S3_ENDPOINT,
      region: env.S3_REGION,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: { accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    });
    await db.connect();
  });

  afterEach(async () => {
    if (usedTokenHashes.size > 0) {
      const rows = await db.query<{ storage_key: string }>(
        "SELECT storage_key FROM public_attachment_uploads WHERE token_hash = ANY($1::text[])",
        [[...usedTokenHashes]],
      );
      for (const row of rows.rows) {
        await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: row.storage_key }));
      }
      await db.query("DELETE FROM public_attachment_uploads WHERE token_hash = ANY($1::text[])", [[...usedTokenHashes]]);
      usedTokenHashes.clear();
    }
    if (usedRateIps.size > 0) {
      const keys = [...usedRateIps].map(publicUploadRateKey);
      await db.query("DELETE FROM public_upload_rate_limits WHERE key_hash = ANY($1::text[])", [keys]);
      usedRateIps.clear();
    }
  });

  afterAll(async () => {
    await db.end();
    s3?.destroy();
  });

  it("stores real JPEG, PNG and WebP photos privately and returns only upload tokens and metadata", async () => {
    const png = new File([PNG_1X1], "现场照片.png", { type: "image/png" });
    const jpeg = new File([JPEG_BYTES], "现场照片.jpg", { type: "image/jpeg" });
    const webp = new File([WEBP_BYTES], "现场照片.webp", { type: "application/octet-stream" });
    const response = await callUpload(buildRequest([png, jpeg, webp], "198.51.100.11"));
    expect(response.status).toBe(201);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const payload = await response.json() as {
      uploads: Array<{ uploadToken: string; originalName: string; mimeType: string; sizeBytes: number; expiresAt: string }>;
    };
    expect(payload.uploads).toHaveLength(3);
    expect(payload.uploads.map((item) => item.mimeType)).toEqual(["image/png", "image/jpeg", "image/webp"]);
    expect(payload.uploads.map((item) => item.sizeBytes)).toEqual([PNG_1X1.length, JPEG_BYTES.length, WEBP_BYTES.length]);
    expect(new Set(payload.uploads.map((item) => item.uploadToken)).size).toBe(3);
    const payloadText = JSON.stringify(payload);
    expect(payloadText).not.toContain("public-report/staging/");
    expect(payloadText).not.toContain("storageKey");
    expect(payloadText).not.toContain(endpoint);
    expect(payloadText).not.toContain(bucket);
    expect(payloadText).not.toMatch(/X-Amz|https?:\/\//i);

    const tokenHashes = payload.uploads.map((item) => hashUploadToken(item.uploadToken));
    tokenHashes.forEach((hash) => usedTokenHashes.add(hash));
    const rows = await db.query<{
      token_hash: string;
      storage_key: string;
      mime_type: string;
      size_bytes: number;
      status: string;
      consumed_at: Date | null;
      expires_at: Date;
      created_at: Date;
    }>(
      `SELECT token_hash, storage_key, mime_type, size_bytes, status, consumed_at, expires_at, created_at
       FROM public_attachment_uploads WHERE token_hash = ANY($1::text[]) ORDER BY mime_type`,
      [tokenHashes],
    );
    expect(rows.rows).toHaveLength(3);
    for (const row of rows.rows) {
      expect(row.token_hash).toBe(hashUploadToken(payload.uploads.find((item) => item.mimeType === row.mime_type)!.uploadToken));
      expect(row.storage_key).toMatch(/^public-report\/staging\/\d{4}\/\d{2}\/[0-9a-f-]{36}\.(jpg|png|webp)$/);
      expect(row.status).toBe("STAGED");
      expect(row.consumed_at).toBeNull();
      expect(row.expires_at.getTime()).toBeGreaterThan(row.created_at.getTime());
      const head = await s3.send(new HeadObjectCommand({ Bucket: bucket, Key: row.storage_key }));
      expect(head.ContentType).toBe(row.mime_type);
      expect(head.ContentLength).toBe(row.size_bytes);
    }
    const acl = await s3.send(new GetBucketAclCommand({ Bucket: bucket }));
    expect(acl.Grants?.some((grant) => grant.Grantee?.Type === "Group")).toBe(false);
    const publicAccessBlock = await s3.send(new GetPublicAccessBlockCommand({ Bucket: bucket }));
    expect(publicAccessBlock.PublicAccessBlockConfiguration).toMatchObject({
      BlockPublicAcls: true,
      IgnorePublicAcls: true,
      BlockPublicPolicy: true,
      RestrictPublicBuckets: true,
    });
    expect("GET" in publicUploadRoute).toBe(false);
    expect("HEAD" in publicUploadRoute).toBe(false);
    expect("PUT" in publicUploadRoute).toBe(false);
    expect("DELETE" in publicUploadRoute).toBe(false);
  });

  it("rejects files whose real content is not an allowed image even when named and typed as JPEG", async () => {
    const beforeKeys = await listStagingKeys();
    const fake = new File([Buffer.from("not a real jpeg image, just plain text")], "fake.jpg", { type: "image/jpeg" });
    const response = await callUpload(buildRequest([fake], "198.51.100.12"));
    expect(response.status).toBe(400);
    expect((await readError(response)).error.code).toBe("UNSUPPORTED_FILE_TYPE");
    expect(await listStagingKeys()).toEqual(beforeKeys);
  });

  it("rejects files larger than the configured per-file limit", async () => {
    const { maxFileBytes } = getPublicUploadConfig();
    const beforeKeys = await listStagingKeys();
    const oversized = Buffer.alloc(maxFileBytes + 1);
    oversized.set([0xff, 0xd8, 0xff, 0xe0], 0);
    oversized.set([0xff, 0xd9], oversized.length - 2);
    const file = new File([oversized], "too-large.jpg", { type: "image/jpeg" });
    const response = await callUpload(buildRequest([file], "198.51.100.13"));
    expect(response.status).toBe(413);
    expect((await readError(response)).error.code).toBe("FILE_TOO_LARGE");
    expect(await listStagingKeys()).toEqual(beforeKeys);
  });

  it("rejects more than the configured number of photos and empty submissions", async () => {
    const { maxFiles } = getPublicUploadConfig();
    const beforeKeys = await listStagingKeys();
    const files = Array.from({ length: maxFiles + 1 }, (_, index) =>
      new File([PNG_1X1], `photo-${index + 1}.png`, { type: "image/png" }),
    );
    const tooMany = await callUpload(buildRequest(files, "198.51.100.14"));
    expect(tooMany.status).toBe(400);
    expect((await readError(tooMany)).error.code).toBe("TOO_MANY_FILES");

    const empty = await callUpload(buildRequest([], "198.51.100.15"));
    expect(empty.status).toBe(400);
    expect((await readError(empty)).error.code).toBe("PHOTO_REQUIRED");
    expect(await listStagingKeys()).toEqual(beforeKeys);
  });

  it("rejects non-file photo fields", async () => {
    const formData = new FormData();
    formData.append("photos", "plain-text-field");
    usedRateIps.add("198.51.100.16");
    const response = await callUpload(new Request("http://localhost/api/v1/public/report/attachments", {
      method: "POST",
      headers: { "x-real-ip": "198.51.100.16" },
      body: formData,
    }));
    expect(response.status).toBe(400);
    expect((await readError(response)).error.code).toBe("INVALID_INPUT");
  });

  it("rate limits repeated upload attempts per client IP", async () => {
    const ip = "198.51.100.17";
    const config = getPublicUploadConfig();
    const key = publicUploadRateKey(ip);
    await db.query(
      `INSERT INTO public_upload_rate_limits (key_hash, window_started_at, request_count, updated_at)
       VALUES ($1, CURRENT_TIMESTAMP, $2, CURRENT_TIMESTAMP)`,
      [key, config.rateMaxRequests],
    );
    const response = await callUpload(buildRequest(
      [new File([PNG_1X1], "rate-limit.png", { type: "image/png" })],
      ip,
    ));
    expect(response.status).toBe(429);
    expect((await readError(response)).error.code).toBe("RATE_LIMITED");
    expect(Number(response.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

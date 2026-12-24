import { describe, expect, it } from "vitest";
import { createPrivateObjectSignedUrl } from "../../src/lib/storage";
import {
  WORK_ORDER_ATTACHMENT_MAX_PER_ORDER,
  WORK_ORDER_ATTACHMENT_SIGNED_URL_TTL_SECONDS,
  buildWorkOrderAttachmentStorageKey,
  getWorkOrderAttachmentConfig,
  workOrderAttachmentUploadRateKey,
} from "../../src/modules/attachments/work-order-attachments";

const requiredEnv: Record<string, string> = {
  DATABASE_URL: "postgresql://user:pass@localhost:5432/after_sales_test",
  AUTH_SECRET: "unit-test-auth-secret-with-at-least-32-characters",
  AUTH_USE_SECURE_COOKIES: "false",
  S3_ENDPOINT: "http://localhost:4566",
  S3_REGION: "us-east-1",
  S3_BUCKET: "after-sales-test",
  S3_ACCESS_KEY: "test",
  S3_SECRET_ACCESS_KEY: "test-secret",
  S3_FORCE_PATH_STYLE: "true",
};
for (const [key, value] of Object.entries(requiredEnv)) {
  if (!process.env[key]) process.env[key] = value;
}

describe("work order attachment storage and limits", () => {
  it("builds opaque private storage keys scoped to the work order and month", () => {
    const key = buildWorkOrderAttachmentStorageKey(
      "8f4f4db4-3d9f-4f8e-b0a8-2f5f5e4b6b5c",
      "0c8e2a44-84d2-4d35-94a7-6d35aca1a479",
      "webp",
      new Date("2026-12-24T08:00:00.000Z"),
    );
    expect(key).toBe(
      "work-orders/8f4f4db4-3d9f-4f8e-b0a8-2f5f5e4b6b5c/service/2026/12/0c8e2a44-84d2-4d35-94a7-6d35aca1a479.webp",
    );
    expect(key).not.toContain("..");
  });

  it("uses bounded per-order counts, request limits and short signed URL lifetimes", () => {
    const config = getWorkOrderAttachmentConfig();
    expect(config.maxPerOrder).toBe(WORK_ORDER_ATTACHMENT_MAX_PER_ORDER);
    expect(config.maxPerOrder).toBe(10);
    expect(config.maxFileBytes).toBe(8 * 1024 * 1024);
    expect(WORK_ORDER_ATTACHMENT_SIGNED_URL_TTL_SECONDS).toBe(60);
  });

  it("hashes technician rate keys without exposing the user id", () => {
    const first = workOrderAttachmentUploadRateKey("user-a");
    const second = workOrderAttachmentUploadRateKey("user-a");
    const other = workOrderAttachmentUploadRateKey("user-b");
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    expect(first).toBe(second);
    expect(first).not.toBe(other);
    expect(first).not.toContain("user-a");
  });

  it("creates a short-lived signed GET URL instead of a permanent public link", async () => {
    const url = await createPrivateObjectSignedUrl("work-orders/order-id/service/2026/12/photo.jpg", 60);
    const parsed = new URL(url);
    expect(parsed.pathname).toContain("work-orders/order-id/service/2026/12/photo.jpg");
    expect(parsed.searchParams.get("X-Amz-Expires")).toBe("60");
    expect(parsed.searchParams.get("X-Amz-Algorithm")).toBe("AWS4-HMAC-SHA256");
    expect(parsed.searchParams.get("X-Amz-Signature")).toMatch(/^[0-9a-f]+$/);
    expect(url).not.toBe("work-orders/order-id/service/2026/12/photo.jpg");
  });
});

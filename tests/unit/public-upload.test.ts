import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import { readFormDataWithLimit } from "../../src/modules/attachments/multipart";
import {
  formatBytes,
  validatePublicPhotoSelection,
  type PublicUploadLimits,
} from "../../src/modules/attachments/public-upload";
import {
  buildStagingStorageKey,
  getClientIp,
  hashUploadToken,
  publicUploadRateKey,
  sanitizeOriginalName,
} from "../../src/modules/attachments/public-upload-security";

const limits: PublicUploadLimits = { maxFiles: 2, maxFileBytes: 1024 };

describe("public upload selection limits", () => {
  it("formats byte limits for display", () => {
    expect(formatBytes(8 * 1024 * 1024)).toBe("8 MB");
    expect(formatBytes(1536)).toBe("2 KB");
    expect(formatBytes(500)).toBe("500 B");
  });

  it("accepts valid photo selections", () => {
    expect(validatePublicPhotoSelection([
      { name: "a.jpg", size: 100 },
      { name: "b.png", size: 1024 },
    ], limits)).toBeNull();
  });

  it("rejects empty selections, too many files, empty files and oversized files", () => {
    expect(validatePublicPhotoSelection([], limits)).toContain("请先选择");
    expect(validatePublicPhotoSelection([
      { name: "a.jpg", size: 100 },
      { name: "b.png", size: 100 },
      { name: "c.webp", size: 100 },
    ], limits)).toContain("最多上传 2 张");
    expect(validatePublicPhotoSelection([{ name: "empty.jpg", size: 0 }], limits)).toContain("内容为空");
    expect(validatePublicPhotoSelection([{ name: "big.jpg", size: 1025 }], limits)).toContain("超过单张");
  });
});

describe("public upload security helpers", () => {
  it("strips paths and control characters from display names", () => {
    expect(sanitizeOriginalName("C:\\private\\photo.jpg")).toBe("photo.jpg");
    expect(sanitizeOriginalName("../../etc/passwd")).toBe("passwd");
    expect(sanitizeOriginalName("bad\u0000\nname.png")).toBe("badname.png");
    expect(sanitizeOriginalName("   ")).toBe("photo");
    expect(sanitizeOriginalName(undefined)).toBe("photo");
    expect(Array.from(sanitizeOriginalName("图".repeat(300)))).toHaveLength(255);
  });

  it("hashes upload tokens and client IP rate keys without storing raw values", () => {
    const tokenHash = hashUploadToken("token-value");
    expect(tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash).not.toContain("token-value");
    const rateKey = publicUploadRateKey("192.0.2.10");
    expect(rateKey).toMatch(/^[0-9a-f]{64}$/);
    expect(rateKey).not.toContain("192.0.2.10");
  });

  it("extracts the client IP from trusted proxy headers", () => {
    expect(getClientIp(new Headers({ "x-real-ip": "198.51.100.8", "x-forwarded-for": "203.0.113.9" }))).toBe("198.51.100.8");
    expect(getClientIp(new Headers({ "x-forwarded-for": "203.0.113.9, 198.51.100.4" }))).toBe("198.51.100.4");
    expect(getClientIp(new Headers())).toBe("unknown");
  });

  it("builds opaque storage keys without user-controlled names", () => {
    const key = buildStagingStorageKey(new Date("2026-12-23T08:00:00.000Z"), "0c8e2a44-84d2-4d35-94a7-6d35aca1a479", "png");
    expect(key).toBe("public-report/staging/2026/12/0c8e2a44-84d2-4d35-94a7-6d35aca1a479.png");
  });
});

describe("multipart request limits", () => {
  it("parses multipart photos within the request limit", async () => {
    const formData = new FormData();
    formData.append("photos", new File([Buffer.from("fake-jpeg-bytes")], "现场.jpg", { type: "image/jpeg" }));
    const request = new Request("http://localhost/upload", { method: "POST", body: formData });
    const parsed = await readFormDataWithLimit(request, 64 * 1024);
    const file = parsed.get("photos");
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe("现场.jpg");
    expect((file as File).size).toBe(15);
  });

  it("rejects non-multipart requests", async () => {
    const request = new Request("http://localhost/upload", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    await expect(readFormDataWithLimit(request, 1024)).rejects.toMatchObject({
      status: 415,
      code: "UNSUPPORTED_MEDIA_TYPE",
    });
  });

  it("rejects requests whose content-length exceeds the limit", async () => {
    const request = new Request("http://localhost/upload", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=x",
        "content-length": "4096",
      },
      body: "small",
    });
    await expect(readFormDataWithLimit(request, 1024)).rejects.toMatchObject({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
    });
  });

  it("counts streamed bytes and rejects bodies that exceed the limit without a trustworthy content-length", async () => {
    const chunk = new Uint8Array(600);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunk);
        controller.enqueue(chunk);
        controller.close();
      },
    });
    const request = new Request("http://localhost/upload", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=x" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    try {
      await readFormDataWithLimit(request, 1024);
      throw new Error("expected upload body to be rejected");
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 413, code: "PAYLOAD_TOO_LARGE" });
    }
  });
});

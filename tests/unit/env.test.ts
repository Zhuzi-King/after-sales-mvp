import { describe, expect, it } from "vitest";
import { parseEnv } from "../../src/lib/env";

const validEnv = {
  DATABASE_URL: "postgresql://user:secret@localhost:5432/after_sales",
  AUTH_SECRET: "test-only-auth-secret-with-at-least-32-characters",
  S3_ENDPOINT: "http://localhost:4566",
  S3_REGION: "us-east-1",
  S3_BUCKET: "after-sales-test",
  S3_ACCESS_KEY: "test",
  S3_SECRET_ACCESS_KEY: "test-secret",
};

describe("environment validation", () => {
  it("parses the required PostgreSQL and S3 settings and public upload defaults", () => {
    const env = parseEnv(validEnv);
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.S3_BUCKET).toBe("after-sales-test");
    expect(env.PUBLIC_UPLOAD_MAX_FILES).toBe(5);
    expect(env.PUBLIC_UPLOAD_MAX_BYTES).toBe(8 * 1024 * 1024);
    expect(env.PUBLIC_UPLOAD_RATE_WINDOW_SECONDS).toBe(600);
    expect(env.PUBLIC_UPLOAD_RATE_MAX_REQUESTS).toBe(20);
  });

  it("parses configured public upload limits and rejects invalid values", () => {
    const env = parseEnv({
      ...validEnv,
      PUBLIC_UPLOAD_MAX_FILES: "3",
      PUBLIC_UPLOAD_MAX_BYTES: "1048576",
      PUBLIC_UPLOAD_RATE_WINDOW_SECONDS: "60",
      PUBLIC_UPLOAD_RATE_MAX_REQUESTS: "5",
    });
    expect(env.PUBLIC_UPLOAD_MAX_FILES).toBe(3);
    expect(env.PUBLIC_UPLOAD_MAX_BYTES).toBe(1048576);
    expect(env.PUBLIC_UPLOAD_RATE_WINDOW_SECONDS).toBe(60);
    expect(env.PUBLIC_UPLOAD_RATE_MAX_REQUESTS).toBe(5);
    expect(() => parseEnv({ ...validEnv, PUBLIC_UPLOAD_MAX_FILES: "0" })).toThrowError(/PUBLIC_UPLOAD_MAX_FILES/);
    expect(() => parseEnv({ ...validEnv, PUBLIC_UPLOAD_MAX_BYTES: "100" })).toThrowError(/PUBLIC_UPLOAD_MAX_BYTES/);
  });

  it("reports missing variables without exposing secret values", () => {
    expect(() => parseEnv({ ...validEnv, DATABASE_URL: "not-a-url" })).toThrowError(/DATABASE_URL/);
    try {
      parseEnv({ ...validEnv, DATABASE_URL: "not-a-url" });
    } catch (error) {
      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).not.toContain("secret");
      expect((error as Error).message).not.toContain("test-secret");
    }
  });
});

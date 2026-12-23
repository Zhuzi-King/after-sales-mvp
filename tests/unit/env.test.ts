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
  it("parses the required PostgreSQL and S3 settings", () => {
    const env = parseEnv(validEnv);
    expect(env.S3_FORCE_PATH_STYLE).toBe(true);
    expect(env.S3_BUCKET).toBe("after-sales-test");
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

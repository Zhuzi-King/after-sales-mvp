import { describe, expect, it } from "vitest";
import {
  assertSeedConfirmation,
  TEST_SEED_ACCOUNTS,
  validateSeedAccount,
  validateSeedPassword,
} from "../../scripts/seed-test-users";

describe("test user seed policy", () => {
  it("defines all four roles with both technician worker types", () => {
    const roles = TEST_SEED_ACCOUNTS.map((account) => account.role);
    expect(new Set(roles)).toEqual(new Set(["ADMIN", "CUSTOMER_SERVICE", "TECHNICIAN", "WAREHOUSE"]));
    expect(TEST_SEED_ACCOUNTS.filter((account) => account.role === "TECHNICIAN").map((account) => account.workerType))
      .toEqual(["INTERNAL", "OUTSOURCED"]);
    for (const account of TEST_SEED_ACCOUNTS) validateSeedAccount(account);
  });

  it("rejects invalid technician metadata and passwords", () => {
    expect(() => validateSeedAccount({ username: "bad-tech", name: "测试", role: "TECHNICIAN", workerType: null })).toThrow();
    expect(() => validateSeedAccount({ username: "bad-admin", name: "测试", role: "ADMIN", workerType: "INTERNAL" })).toThrow();
    expect(() => validateSeedPassword("short")).toThrow();
    expect(() => validateSeedPassword("x".repeat(129))).toThrow();
    expect(validateSeedPassword("valid-pass")).toBe("valid-pass");
  });

  it("requires explicit test confirmation and refuses production", () => {
    expect(() => assertSeedConfirmation({})).toThrow(/SEED_TEST_CONFIRM/);
    expect(() => assertSeedConfirmation({ SEED_TEST_CONFIRM: "test-only", NODE_ENV: "production" })).toThrow(/production/);
    expect(() => assertSeedConfirmation({ SEED_TEST_CONFIRM: "test-only", NODE_ENV: "test" })).not.toThrow();
  });
});

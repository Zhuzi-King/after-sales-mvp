import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import { createUserSchema, listUsersQuerySchema, normalizeWorkerType } from "../../src/modules/users/validation";

describe("user management validation", () => {
  it("normalizes a valid username and applies list defaults", () => {
    const user = createUserSchema.parse({
      username: " Technician.01 ",
      password: "valid-password",
      name: "维修员",
      role: "TECHNICIAN",
      workerType: "INTERNAL",
    });
    expect(user.username).toBe("technician.01");
    expect(listUsersQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
  });

  it("requires worker type for technicians and clears it for other roles", () => {
    expect(normalizeWorkerType("TECHNICIAN", "OUTSOURCED")).toBe("OUTSOURCED");
    expect(normalizeWorkerType("WAREHOUSE", "INTERNAL")).toBeNull();
    expect(() => normalizeWorkerType("TECHNICIAN", null)).toThrowError(ApiError);
  });

  it("rejects short passwords and invalid usernames", () => {
    expect(() => createUserSchema.parse({ username: "x", password: "short", name: "用户", role: "ADMIN" })).toThrow();
  });
});

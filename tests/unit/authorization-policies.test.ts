import { describe, expect, it } from "vitest";
import type { UserRole } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import { hasPermission, type PolicyUser } from "../../src/modules/auth/permissions";
import { assertInventoryReadAccess } from "../../src/modules/inventory/access";
import {
  assertWorkOrderOperation,
  assertWorkOrderReadAccess,
  getWorkOrderAccess,
} from "../../src/modules/work-orders/access";

function user(role: UserRole, id = `${role.toLowerCase()}-1`): PolicyUser {
  return { id, role };
}

function apiError(action: () => void) {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error("Expected an ApiError");
}

describe("fixed role permissions", () => {
  it("restricts user management and audit logs to administrators", () => {
    expect(hasPermission("ADMIN", "users:manage")).toBe(true);
    expect(hasPermission("ADMIN", "audit:read")).toBe(true);
    for (const role of ["CUSTOMER_SERVICE", "TECHNICIAN", "WAREHOUSE"] as const) {
      expect(hasPermission(role, "users:manage")).toBe(false);
      expect(hasPermission(role, "audit:read")).toBe(false);
    }
  });

  it("allows only service, administrators and technicians to create work orders", () => {
    expect(hasPermission("ADMIN", "work-orders:create")).toBe(true);
    expect(hasPermission("CUSTOMER_SERVICE", "work-orders:create")).toBe(true);
    expect(hasPermission("TECHNICIAN", "work-orders:create")).toBe(true);
    expect(hasPermission("WAREHOUSE", "work-orders:create")).toBe(false);
  });

  it("keeps dispatch and review with service and administrators", () => {
    for (const role of ["ADMIN", "CUSTOMER_SERVICE"] as const) {
      expect(hasPermission(role, "work-orders:dispatch")).toBe(true);
      expect(hasPermission(role, "work-orders:review")).toBe(true);
    }
    for (const role of ["TECHNICIAN", "WAREHOUSE"] as const) {
      expect(hasPermission(role, "work-orders:dispatch")).toBe(false);
      expect(hasPermission(role, "work-orders:review")).toBe(false);
    }
  });

  it("allows only technicians to operate assigned work orders", () => {
    for (const role of ["ADMIN", "CUSTOMER_SERVICE", "WAREHOUSE"] as const) {
      expect(hasPermission(role, "work-orders:operate")).toBe(false);
    }
    expect(hasPermission("TECHNICIAN", "work-orders:operate")).toBe(true);
  });

  it("limits warehouse work-order reads to part-handling summaries", () => {
    expect(hasPermission("WAREHOUSE", "work-orders:read-part-summary")).toBe(true);
    expect(hasPermission("WAREHOUSE", "work-orders:read")).toBe(false);
    expect(hasPermission("WAREHOUSE", "customer-device:manage")).toBe(false);
  });

  it("keeps inventory management with warehouse staff and administrators", () => {
    expect(hasPermission("ADMIN", "inventory:manage")).toBe(true);
    expect(hasPermission("WAREHOUSE", "inventory:manage")).toBe(true);
    expect(hasPermission("CUSTOMER_SERVICE", "inventory:manage")).toBe(false);
    expect(hasPermission("TECHNICIAN", "inventory:manage")).toBe(false);
  });
});

describe("work-order record scope", () => {
  const record = {
    assigneeId: "technician-current",
    previousAssigneeIds: ["technician-former"],
    status: "PENDING_ACCEPT",
  } as const;

  it("gives administrators and customer service full read access", () => {
    expect(assertWorkOrderReadAccess(user("ADMIN"), record)).toBe("ALL");
    expect(assertWorkOrderReadAccess(user("CUSTOMER_SERVICE"), record)).toBe("ALL");
  });

  it("distinguishes current, former and unrelated technicians", () => {
    expect(getWorkOrderAccess(user("TECHNICIAN", "technician-current"), record)).toBe("CURRENT_ASSIGNEE");
    expect(getWorkOrderAccess(user("TECHNICIAN", "technician-former"), record)).toBe("FORMER_ASSIGNEE");
    expect(getWorkOrderAccess(user("TECHNICIAN", "technician-other"), record)).toBeNull();
  });

  it("gives warehouse staff only the part summary", () => {
    expect(assertWorkOrderReadAccess(user("WAREHOUSE"), record)).toBe("PART_SUMMARY");
  });

  it("rejects an unrelated technician record", () => {
    const error = apiError(() => assertWorkOrderReadAccess(user("TECHNICIAN", "technician-other"), record));
    expect(error.status).toBe(403);
    expect(error.code).toBe("WORK_ORDER_OUT_OF_SCOPE");
  });

  it("allows the current assignee to operate in an allowed state", () => {
    expect(() => assertWorkOrderOperation(
      user("TECHNICIAN", "technician-current"),
      record,
      ["PENDING_ACCEPT"],
    )).not.toThrow();
  });

  it("makes a former assignee read-only", () => {
    const error = apiError(() => assertWorkOrderOperation(
      user("TECHNICIAN", "technician-former"),
      record,
      ["PENDING_ACCEPT"],
    ));
    expect(error.status).toBe(403);
    expect(error.code).toBe("WORK_ORDER_READ_ONLY");
  });

  it("rejects another technician before evaluating the record state", () => {
    const error = apiError(() => assertWorkOrderOperation(
      user("TECHNICIAN", "technician-other"),
      { ...record, status: "COMPLETED" },
      ["PENDING_ACCEPT"],
    ));
    expect(error.status).toBe(403);
    expect(error.code).toBe("WORK_ORDER_OUT_OF_SCOPE");
  });

  it("rejects an illegal state for the current assignee", () => {
    const error = apiError(() => assertWorkOrderOperation(
      user("TECHNICIAN", "technician-current"),
      record,
      ["IN_SERVICE"],
    ));
    expect(error.status).toBe(409);
    expect(error.code).toBe("INVALID_WORK_ORDER_STATE");
  });

  it("does not let an administrator bypass the current-assignee operation rule", () => {
    const error = apiError(() => assertWorkOrderOperation(user("ADMIN"), record, ["PENDING_ACCEPT"]));
    expect(error.status).toBe(403);
    expect(error.code).toBe("FORBIDDEN");
  });
});

describe("inventory record scope", () => {
  it("allows administrators and warehouse staff to read every ownership view", () => {
    for (const role of ["ADMIN", "WAREHOUSE"] as const) {
      expect(() => assertInventoryReadAccess(user(role), { kind: "MAIN_WAREHOUSE" })).not.toThrow();
      expect(() => assertInventoryReadAccess(user(role), { kind: "TOTAL" })).not.toThrow();
      expect(() => assertInventoryReadAccess(user(role), { kind: "PERSON", technicianId: "anyone" })).not.toThrow();
    }
  });

  it("allows customer service to read only main-stock and aggregate views", () => {
    const service = user("CUSTOMER_SERVICE");
    expect(() => assertInventoryReadAccess(service, { kind: "MAIN_WAREHOUSE" })).not.toThrow();
    expect(() => assertInventoryReadAccess(service, { kind: "TOTAL" })).not.toThrow();
    const error = apiError(() => assertInventoryReadAccess(service, { kind: "PERSON", technicianId: "technician-1" }));
    expect(error.code).toBe("INVENTORY_OUT_OF_SCOPE");
  });

  it("allows technicians to read only their own stock", () => {
    const technician = user("TECHNICIAN", "technician-self");
    expect(() => assertInventoryReadAccess(technician, { kind: "PERSON", technicianId: "technician-self" })).not.toThrow();
    for (const view of [
      { kind: "MAIN_WAREHOUSE" },
      { kind: "TOTAL" },
      { kind: "PERSON", technicianId: "technician-other" },
    ] as const) {
      const error = apiError(() => assertInventoryReadAccess(technician, view));
      expect(error.status).toBe(403);
      expect(error.code).toBe("INVENTORY_OUT_OF_SCOPE");
    }
  });
});

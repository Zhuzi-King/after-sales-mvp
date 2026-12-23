import { describe, expect, it } from "vitest";
import type { UserRole } from "../../src/generated/prisma/client";
import { ApiError } from "../../src/lib/api";
import { hasPermission } from "../../src/modules/auth/permissions";
import { assertDeviceLookupAccess } from "../../src/modules/devices/access";
import { deviceSnLookupQuerySchema } from "../../src/modules/devices/sn-lookup";

describe("device SN lookup access", () => {
  it("allows administrators, customer service and technicians to look up by SN", () => {
    for (const role of ["ADMIN", "CUSTOMER_SERVICE", "TECHNICIAN"] as const) {
      expect(hasPermission(role, "device:lookup-by-sn")).toBe(true);
      expect(() => assertDeviceLookupAccess({ id: `${role}-1`, role })).not.toThrow();
    }
  });

  it("rejects warehouse staff without the SN lookup permission", () => {
    expect(hasPermission("WAREHOUSE", "device:lookup-by-sn")).toBe(false);
    let error: unknown;
    try {
      assertDeviceLookupAccess({ id: "warehouse-1", role: "WAREHOUSE" as UserRole });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 403, code: "FORBIDDEN" });
  });
});

describe("device SN lookup query", () => {
  it("trims and normalizes the serial number", () => {
    expect(deviceSnLookupQuerySchema.parse({ serialNo: "  sn-aBc-001  " }))
      .toEqual({ serialNo: "SN-ABC-001" });
  });

  it("rejects missing, blank, non-printable or overlong serial numbers", () => {
    expect(() => deviceSnLookupQuerySchema.parse({})).toThrow();
    expect(() => deviceSnLookupQuerySchema.parse({ serialNo: "   " })).toThrow();
    expect(() => deviceSnLookupQuerySchema.parse({ serialNo: "SN 001" })).toThrow();
    expect(() => deviceSnLookupQuerySchema.parse({ serialNo: "SN\n001" })).toThrow();
    expect(() => deviceSnLookupQuerySchema.parse({ serialNo: "A".repeat(101) })).toThrow();
  });

  it("rejects unexpected query fields instead of expanding the summary", () => {
    expect(() => deviceSnLookupQuerySchema.parse({
      serialNo: "SN-001",
      includeWorkOrders: "true",
    })).toThrow();
    expect(() => deviceSnLookupQuerySchema.parse({
      serialNo: "SN-001",
      customerId: "11111111-1111-4111-8111-111111111111",
    })).toThrow();
  });
});

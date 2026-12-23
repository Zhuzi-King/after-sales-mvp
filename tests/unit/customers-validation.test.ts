import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import { assertPermission, hasPermission } from "../../src/modules/auth/permissions";
import {
  createCustomerSchema,
  createStoreSchema,
  listCustomerOptionsQuerySchema,
  listCustomersQuerySchema,
  listStoreOptionsQuerySchema,
  listStoresQuerySchema,
  updateCustomerSchema,
  updateStoreSchema,
} from "../../src/modules/customers/validation";

describe("customer and store validation", () => {
  it("normalizes archive codes and optional empty text", () => {
    const customer = createCustomerSchema.parse({
      customerCode: "  cust-001  ",
      name: " 测试商超客户 ",
      contactName: "   ",
      contactPhone: " 010-12345678 ",
      notes: "",
    });
    expect(customer).toEqual({
      customerCode: "CUST-001",
      name: "测试商超客户",
      contactName: null,
      contactPhone: "010-12345678",
      notes: null,
    });

    const store = createStoreSchema.parse({
      customerId: "11111111-1111-4111-8111-111111111111",
      storeCode: " store-001 ",
      name: " 一号门店 ",
      address: " 北京市测试路 1 号 ",
    });
    expect(store).toMatchObject({ storeCode: "STORE-001", name: "一号门店", address: "北京市测试路 1 号" });
  });

  it("rejects invalid codes, missing required fields and empty updates", () => {
    expect(() => createCustomerSchema.parse({ customerCode: "客户 001", name: "客户" })).toThrow();
    expect(() => createCustomerSchema.parse({ customerCode: "C1", name: "   " })).toThrow();
    expect(() => createStoreSchema.parse({
      customerId: "not-a-uuid",
      storeCode: "S1",
      name: "门店",
      address: "地址",
    })).toThrow();
    expect(() => createStoreSchema.parse({
      customerId: "11111111-1111-4111-8111-111111111111",
      storeCode: "S1",
      name: "门店",
      address: " ",
    })).toThrow();
    expect(() => updateCustomerSchema.parse({})).toThrow();
    expect(() => updateStoreSchema.parse({})).toThrow();
    expect(() => updateCustomerSchema.parse({ status: "DELETED" })).toThrow();
  });

  it("applies default pagination and validates list filters", () => {
    expect(listCustomersQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(listStoresQuerySchema.parse({ status: "ACTIVE" })).toEqual({ status: "ACTIVE", page: 1, pageSize: 20 });
    expect(() => listCustomersQuerySchema.parse({ pageSize: 101 })).toThrow();
    expect(() => listStoresQuerySchema.parse({ customerId: "bad-id" })).toThrow();
  });

  it("keeps work-order option queries active-only by default and requires a customer for store options", () => {
    expect(listCustomerOptionsQuerySchema.parse({})).toEqual({ includeDisabled: false, limit: 100 });
    expect(listCustomerOptionsQuerySchema.parse({ includeDisabled: "true", limit: "20" })).toEqual({ includeDisabled: true, limit: 20 });
    expect(listStoreOptionsQuerySchema.parse({ customerId: "11111111-1111-4111-8111-111111111111" })).toEqual({
      customerId: "11111111-1111-4111-8111-111111111111",
      limit: 100,
    });
    expect(listStoreOptionsQuerySchema.parse({
      customerId: "11111111-1111-4111-8111-111111111111",
      includeDisabled: true,
    })).toMatchObject({ includeDisabled: true });
    expect(() => listStoreOptionsQuerySchema.parse({})).toThrow();
  });

  it("allows only administrators and customer service to manage customer-device archives", () => {
    for (const role of ["ADMIN", "CUSTOMER_SERVICE"] as const) {
      expect(hasPermission(role, "customer-device:manage")).toBe(true);
      expect(() => assertPermission({ id: `${role}-1`, role }, "customer-device:manage")).not.toThrow();
    }
    for (const role of ["TECHNICIAN", "WAREHOUSE"] as const) {
      expect(hasPermission(role, "customer-device:manage")).toBe(false);
      try {
        assertPermission({ id: `${role}-1`, role }, "customer-device:manage");
        throw new Error("Expected permission failure");
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        expect(error).toMatchObject({ status: 403, code: "FORBIDDEN" });
      }
    }
  });
});

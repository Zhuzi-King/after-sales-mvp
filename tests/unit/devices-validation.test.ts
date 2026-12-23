import { describe, expect, it } from "vitest";
import { getVisibleBackendItem } from "../../src/modules/auth/navigation";
import {
  createDeviceSchema,
  listDevicesQuerySchema,
  updateDeviceSchema,
} from "../../src/modules/devices/validation";

const storeId = "11111111-1111-4111-8111-111111111111";

describe("device validation", () => {
  it("normalizes serial numbers, device codes and optional text fields", () => {
    const device = createDeviceSchema.parse({
      storeId,
      deviceCode: "  dev-001  ",
      serialNo: "  sn-AbC-001  ",
      brand: "   ",
      productSeries: "  自助收银 X 系列  ",
      model: "",
      installedAt: " 2026-01-05 ",
      warrantyStart: "2026-01-05",
      warrantyEnd: "2029-01-04",
    });

    expect(device).toEqual({
      storeId,
      deviceCode: "DEV-001",
      serialNo: "SN-ABC-001",
      brand: null,
      productSeries: "自助收银 X 系列",
      model: null,
      installedAt: "2026-01-05",
      warrantyStart: "2026-01-05",
      warrantyEnd: "2029-01-04",
    });
  });

  it("rejects invalid SNs, dates, warranty ranges and empty updates", () => {
    expect(() => createDeviceSchema.parse({
      storeId,
      deviceCode: "DEV-001",
      serialNo: "   ",
      productSeries: "系列",
    })).toThrow();
    expect(() => createDeviceSchema.parse({
      storeId,
      deviceCode: "DEV-001",
      serialNo: "SN 001",
      productSeries: "系列",
    })).toThrow();
    expect(() => createDeviceSchema.parse({
      storeId,
      deviceCode: "设备 001",
      serialNo: "SN-001",
      productSeries: "系列",
    })).toThrow();
    expect(() => createDeviceSchema.parse({
      storeId,
      deviceCode: "DEV-001",
      serialNo: "SN-001",
      productSeries: " ",
    })).toThrow();
    expect(() => createDeviceSchema.parse({
      storeId,
      deviceCode: "DEV-001",
      serialNo: "SN-001",
      productSeries: "系列",
      installedAt: "2026-02-30",
    })).toThrow();
    expect(() => createDeviceSchema.parse({
      storeId,
      deviceCode: "DEV-001",
      serialNo: "SN-001",
      productSeries: "系列",
      warrantyStart: "2026-06-01",
      warrantyEnd: "2026-05-31",
    })).toThrow();
    expect(() => updateDeviceSchema.parse({})).toThrow();
    expect(() => updateDeviceSchema.parse({ status: "DISABLED" })).toThrow();
    expect(() => updateDeviceSchema.parse({
      warrantyStart: "2026-06-01",
      warrantyEnd: "2026-05-31",
    })).toThrow();
    expect(updateDeviceSchema.parse({ status: "RETIRED" })).toEqual({ status: "RETIRED" });
  });

  it("applies pagination defaults and validates device list filters", () => {
    expect(listDevicesQuerySchema.parse({})).toEqual({ page: 1, pageSize: 20 });
    expect(listDevicesQuerySchema.parse({
      query: "sn-001",
      customerId: storeId,
      storeId,
      status: "RETIRED",
      page: "2",
      pageSize: "50",
    })).toEqual({
      query: "sn-001",
      customerId: storeId,
      storeId,
      status: "RETIRED",
      page: 2,
      pageSize: 50,
    });
    expect(() => listDevicesQuerySchema.parse({ pageSize: 101 })).toThrow();
    expect(() => listDevicesQuerySchema.parse({ storeId: "bad-id" })).toThrow();
    expect(() => listDevicesQuerySchema.parse({ status: "DISABLED" })).toThrow();
  });

  it("exposes the device archive only to roles with customer-device management permission", () => {
    expect(getVisibleBackendItem("ADMIN", "/admin/devices")).toMatchObject({ plannedTask: null });
    expect(getVisibleBackendItem("CUSTOMER_SERVICE", "/admin/devices")).toMatchObject({ plannedTask: null });
    expect(getVisibleBackendItem("WAREHOUSE", "/admin/devices")).toBeNull();
    expect(getVisibleBackendItem("TECHNICIAN", "/admin/devices")).toBeNull();
  });
});

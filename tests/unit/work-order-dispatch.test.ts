import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { assertWorkOrderDispatcher } from "../../src/modules/work-orders/access";
import {
  DISPATCHABLE_WORK_ORDER_STATUSES,
  REASSIGNABLE_WORK_ORDER_STATUSES,
  assignWorkOrderSchema,
} from "../../src/modules/work-orders/dispatch-service";
import { workOrderReadinessIssues } from "../../src/modules/work-orders/readiness";

function user(role: PolicyUser["role"], id = `${role.toLowerCase()}-1`): PolicyUser {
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

describe("work order dispatch and reassignment validation", () => {
  it("validates assign payloads and normalizes optional reasons", () => {
    const technicianId = "11111111-1111-4111-8111-111111111111";
    expect(assignWorkOrderSchema.parse({
      version: 2,
      technicianId,
      reason: "  按区域分派  ",
    })).toEqual({
      version: 2,
      technicianId,
      reason: "按区域分派",
    });
    expect(assignWorkOrderSchema.parse({ version: 0, technicianId, reason: "" })).toEqual({
      version: 0,
      technicianId,
      reason: null,
    });
    expect(assignWorkOrderSchema.parse({ version: 0, technicianId })).toEqual({
      version: 0,
      technicianId,
      reason: null,
    });
    expect(() => assignWorkOrderSchema.parse({ technicianId })).toThrow();
    expect(() => assignWorkOrderSchema.parse({ version: -1, technicianId })).toThrow();
    expect(() => assignWorkOrderSchema.parse({ version: 1.5, technicianId })).toThrow();
    expect(() => assignWorkOrderSchema.parse({ version: 0, technicianId: "not-a-uuid" })).toThrow();
    expect(() => assignWorkOrderSchema.parse({ version: 0, technicianId, reason: "x".repeat(501) })).toThrow();
    expect(() => assignWorkOrderSchema.parse({ version: 0, technicianId, extra: true })).toThrow();
  });

  it("restricts dispatch and reassignment to customer service and administrators", () => {
    expect(() => assertWorkOrderDispatcher(user("ADMIN"))).not.toThrow();
    expect(() => assertWorkOrderDispatcher(user("CUSTOMER_SERVICE"))).not.toThrow();
    const technicianError = apiError(() => assertWorkOrderDispatcher(user("TECHNICIAN")));
    expect(technicianError.status).toBe(403);
    expect(technicianError.code).toBe("FORBIDDEN");
    const warehouseError = apiError(() => assertWorkOrderDispatcher(user("WAREHOUSE")));
    expect(warehouseError.status).toBe(403);
    expect(warehouseError.code).toBe("FORBIDDEN");
  });

  it("keeps the reviewed source status matrix explicit", () => {
    expect(DISPATCHABLE_WORK_ORDER_STATUSES).toEqual(["PENDING_DISPATCH"]);
    expect(REASSIGNABLE_WORK_ORDER_STATUSES).toEqual(["PENDING_ACCEPT", "PENDING_VISIT"]);
  });
});

describe("work order readiness rules", () => {
  function readyOrder(overrides: Record<string, unknown> = {}) {
    return {
      orderType: "REPAIR" as const,
      customerId: "customer-1",
      storeId: "store-1",
      deviceId: "device-1",
      device: {
        status: "ACTIVE",
        serialNo: "SN-001",
        storeId: "store-1",
        store: { customerId: "customer-1" },
      },
      contactName: "联系人",
      contactPhone: "13800000000",
      storeNameInput: "门店",
      serviceAddress: "地址",
      serialNoSnapshot: "SN-001",
      productSeries: "系列",
      faultDescription: "任务说明",
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
      ...overrides,
    };
  }

  it("passes when archive, snapshot and required fields are consistent", () => {
    expect(workOrderReadinessIssues(readyOrder())).toEqual([]);
  });

  it("reports mismatched archive, missing fields and missing handling method", () => {
    const issues = workOrderReadinessIssues(readyOrder({
      device: {
        status: "RETIRED",
        serialNo: "SN-OTHER",
        storeId: "store-other",
        store: { customerId: "customer-other" },
      },
      productSeries: null,
      serviceType: null,
      handlingMethod: null,
    }));
    expect(issues).toEqual(expect.arrayContaining([
      "关联设备处于启用状态",
      "设备 SN 与设备档案一致",
      "门店归属与设备档案一致",
      "客户归属与设备档案一致",
      "产品系列",
      "服务类型",
      "处理方式",
    ]));

    expect(workOrderReadinessIssues(readyOrder({
      orderType: "INSPECTION",
      serviceType: null,
      handlingMethod: "ONSITE",
    }))).toEqual([]);
    expect(workOrderReadinessIssues(readyOrder({
      orderType: "INSPECTION",
      serviceType: null,
      handlingMethod: null,
    }))).toContain("处理方式");
  });
});

import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import { getVisibleBackendItem } from "../../src/modules/auth/navigation";
import type { PolicyUser } from "../../src/modules/auth/permissions";
import { assertManualWorkOrderCreator } from "../../src/modules/work-orders/access";
import { WORK_ORDER_TYPES } from "../../src/modules/work-orders/constants";
import {
  WORK_ORDER_TASK_LABELS,
  WORK_ORDER_TYPE_LABELS,
  type ManualWorkOrderTypeCode,
} from "../../src/modules/work-orders/manual-create";
import { createManualWorkOrderSchema } from "../../src/modules/work-orders/manual-create-service";

const ids = {
  customerId: "11111111-1111-4111-8111-111111111111",
  storeId: "22222222-2222-4222-8222-222222222222",
  deviceId: "33333333-3333-4333-8333-333333333333",
};

function basePayload(overrides: Record<string, unknown> = {}) {
  return {
    idempotencyKey: "AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA",
    orderType: "REPAIR",
    ...ids,
    contactName: "  张三  ",
    contactPhone: " 13800000000 ",
    storeNameInput: " 门店 A ",
    serviceAddress: " 地址 25 号 ",
    faultDescription: " 设备无法开机 ",
    expectedVisitAt: "2026-12-24T09:30",
    priority: "HIGH",
    serviceType: "IN_WARRANTY",
    handlingMethod: "ONSITE",
    feeAmount: " 12.5 ",
    ...overrides,
  };
}

describe("manual work order creation validation", () => {
  it("normalizes REPAIR payloads and fee amounts", () => {
    const parsed = createManualWorkOrderSchema.parse(basePayload());
    expect(parsed).toMatchObject({
      idempotencyKey: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      orderType: "REPAIR",
      ...ids,
      contactName: "张三",
      contactPhone: "13800000000",
      storeNameInput: "门店 A",
      serviceAddress: "地址 25 号",
      faultDescription: "设备无法开机",
      expectedVisitAt: "2026-12-24T09:30",
      priority: "HIGH",
      serviceType: "IN_WARRANTY",
      handlingMethod: "ONSITE",
      feeAmount: "12.50",
    });
    expect(createManualWorkOrderSchema.parse(basePayload({ feeAmount: "0" })).feeAmount).toBe("0.00");
    expect(createManualWorkOrderSchema.parse(basePayload({ feeAmount: "" })).feeAmount).toBeNull();
    expect(createManualWorkOrderSchema.parse(basePayload({ feeAmount: null })).feeAmount).toBeNull();
    expect(createManualWorkOrderSchema.parse(basePayload({
      orderType: "INSPECTION",
      serviceType: "",
      handlingMethod: "",
      feeAmount: "",
    }))).toMatchObject({ serviceType: null, handlingMethod: null, feeAmount: null });
  });

  it("requires service type and handling method for REPAIR", () => {
    expect(() => createManualWorkOrderSchema.parse(basePayload({ serviceType: null }))).toThrow("维修工单必须选择服务类型");
    expect(() => createManualWorkOrderSchema.parse(basePayload({ handlingMethod: null }))).toThrow("维修工单必须选择处理方式");
    expect(() => createManualWorkOrderSchema.parse(basePayload({ serviceType: undefined }))).toThrow("维修工单必须选择服务类型");
  });

  it("enforces type-specific rules for INSPECTION and INSTALLATION", () => {
    const inspection = createManualWorkOrderSchema.parse(basePayload({
      orderType: "INSPECTION",
      serviceType: null,
      handlingMethod: null,
      feeAmount: "",
      faultDescription: "巡检任务说明",
    }));
    expect(inspection).toMatchObject({
      orderType: "INSPECTION",
      serviceType: null,
      handlingMethod: null,
      feeAmount: null,
    });
    expect(createManualWorkOrderSchema.parse(basePayload({
      orderType: "INSPECTION",
      serviceType: undefined,
      handlingMethod: "REMOTE",
      feeAmount: undefined,
    })).handlingMethod).toBe("REMOTE");
    expect(() => createManualWorkOrderSchema.parse(basePayload({
      orderType: "INSPECTION",
      serviceType: "IN_WARRANTY",
    }))).toThrow("巡检和安装工单不适用服务类型");
    expect(() => createManualWorkOrderSchema.parse(basePayload({
      orderType: "INSPECTION",
      feeAmount: "0",
    }))).toThrow("巡检工单不适用费用");

    const installation = createManualWorkOrderSchema.parse(basePayload({
      orderType: "INSTALLATION",
      serviceType: null,
      handlingMethod: "",
      feeAmount: "0",
      faultDescription: "安装任务说明",
    }));
    expect(installation).toMatchObject({
      orderType: "INSTALLATION",
      serviceType: null,
      handlingMethod: null,
      feeAmount: "0.00",
    });
    expect(() => createManualWorkOrderSchema.parse(basePayload({
      orderType: "INSTALLATION",
      serviceType: "OUT_OF_WARRANTY",
    }))).toThrow("巡检和安装工单不适用服务类型");
  });

  it("rejects malformed or forged payloads", () => {
    expect(() => createManualWorkOrderSchema.parse(basePayload({ orderType: "UNKNOWN" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ idempotencyKey: "not-a-uuid" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ idempotencyKey: undefined }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ customerId: "bad-id" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ storeId: "bad-id" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ deviceId: "bad-id" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ contactName: "   " }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ contactPhone: "x".repeat(33) }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ storeNameInput: "x".repeat(201) }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ faultDescription: "x".repeat(2001) }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ feeAmount: "-1" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ feeAmount: "1.234" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ expectedVisitAt: "2026-02-30T10:00" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ priority: "UNKNOWN" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ source: "CUSTOMER_QR" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ status: "PENDING_CONFIRM" }))).toThrow();
    expect(() => createManualWorkOrderSchema.parse(basePayload({ serialNoSnapshot: "FORGED-SN" }))).toThrow();
  });
});

describe("manual work order permissions and presentation", () => {
  function user(role: PolicyUser["role"]): PolicyUser {
    return { id: `${role.toLowerCase()}-1`, role };
  }

  it("allows only administrators and customer service to create manual orders", () => {
    expect(() => assertManualWorkOrderCreator(user("ADMIN"))).not.toThrow();
    expect(() => assertManualWorkOrderCreator(user("CUSTOMER_SERVICE"))).not.toThrow();
    for (const role of ["WAREHOUSE", "TECHNICIAN"] as const) {
      try {
        assertManualWorkOrderCreator(user(role));
        throw new Error("Expected ApiError");
      } catch (error) {
        expect(error).toBeInstanceOf(ApiError);
        const apiError = error as ApiError;
        expect(apiError.status).toBe(403);
        expect(apiError.code).toBe("FORBIDDEN");
      }
    }
  });

  it("has labels for every work order type and task description", () => {
    const codes = WORK_ORDER_TYPES.map((type) => type.code);
    expect(Object.keys(WORK_ORDER_TYPE_LABELS)).toEqual(codes);
    expect(Object.keys(WORK_ORDER_TASK_LABELS)).toEqual(codes);
    for (const code of codes as ManualWorkOrderTypeCode[]) {
      expect(WORK_ORDER_TASK_LABELS[code].length).toBeGreaterThan(0);
    }
    expect(WORK_ORDER_TASK_LABELS).toEqual({
      REPAIR: "故障描述",
      INSPECTION: "巡检说明",
      INSTALLATION: "安装说明",
    });
  });

  it("marks manual order creation as implemented for service roles and hidden from warehouse", () => {
    expect(getVisibleBackendItem("CUSTOMER_SERVICE", "/admin/work-orders/new")?.plannedTask).toBeNull();
    expect(getVisibleBackendItem("ADMIN", "/admin/work-orders/new")?.plannedTask).toBeNull();
    expect(getVisibleBackendItem("WAREHOUSE", "/admin/work-orders/new")).toBeNull();
    expect(getVisibleBackendItem("TECHNICIAN", "/admin/work-orders/new")).toBeNull();
  });
});

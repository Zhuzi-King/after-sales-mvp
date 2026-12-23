import { describe, expect, it } from "vitest";
import { hasPermission } from "../../src/modules/auth/permissions";
import {
  HANDLING_METHOD_LABELS,
  HANDLING_METHODS,
  SERVICE_TYPE_LABELS,
  SERVICE_TYPES,
  WORK_ORDER_CANCEL_TYPE_LABELS,
  WORK_ORDER_CANCEL_TYPES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_PRIORITY_LABELS,
} from "../../src/modules/work-orders/constants";
import {
  WORK_ORDER_EVENT_ACTIONS,
  cancelReviewOrderSchema,
  confirmReviewOrderSchema,
  updateReviewOrderSchema,
} from "../../src/modules/work-orders/review-service";

describe("repair review update validation", () => {
  it("trims text, clears empty optional fields and normalizes fee amounts", () => {
    const parsed = updateReviewOrderSchema.parse({
      version: 2,
      contactName: "  张三  ",
      contactPhone: " 13800000000 ",
      storeNameInput: " 门店 A ",
      serviceAddress: " 地址 25 号 ",
      serialNoSnapshot: " sn-001 ",
      productSeries: "   ",
      productModel: "",
      expectedVisitAt: "2026-12-24T09:30",
      priority: "HIGH",
      serviceType: "",
      handlingMethod: "ONSITE",
      feeAmount: " 12.5 ",
    });
    expect(parsed).toMatchObject({
      version: 2,
      contactName: "张三",
      contactPhone: "13800000000",
      storeNameInput: "门店 A",
      serviceAddress: "地址 25 号",
      serialNoSnapshot: "sn-001",
      productSeries: null,
      productModel: null,
      expectedVisitAt: "2026-12-24T09:30",
      priority: "HIGH",
      serviceType: null,
      handlingMethod: "ONSITE",
      feeAmount: "12.50",
    });

    expect(updateReviewOrderSchema.parse({ version: 0, feeAmount: "0" }).feeAmount).toBe("0.00");
    expect(updateReviewOrderSchema.parse({ version: 0, feeAmount: "012.5" }).feeAmount).toBe("12.50");
    expect(updateReviewOrderSchema.parse({ version: 0, feeAmount: "" }).feeAmount).toBeNull();
    expect(updateReviewOrderSchema.parse({ version: 0, feeAmount: null }).feeAmount).toBeNull();
    expect(updateReviewOrderSchema.parse({ version: 0, expectedVisitAt: "" }).expectedVisitAt).toBeNull();
    expect(updateReviewOrderSchema.parse({ version: 0, expectedVisitAt: null }).expectedVisitAt).toBeNull();
  });

  it("rejects malformed update payloads", () => {
    expect(() => updateReviewOrderSchema.parse({})).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: -1, productSeries: "系列" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 1.5, productSeries: "系列" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0 })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, unknownField: "x" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, contactName: "   " })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, contactName: "x".repeat(51) })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, serialNoSnapshot: "SN 001" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, productSeries: "x".repeat(101) })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, feeAmount: "-1" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, feeAmount: "1.234" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, feeAmount: "abc" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, expectedVisitAt: "2026-02-30T10:00" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, expectedVisitAt: "2026-12-24 09:30" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, serviceType: "UNKNOWN" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, handlingMethod: "UNKNOWN" })).toThrow();
    expect(() => updateReviewOrderSchema.parse({ version: 0, deviceId: "not-a-uuid" })).toThrow();
  });
});

describe("repair confirm and cancel validation", () => {
  it("validates confirm and cancel payloads", () => {
    expect(confirmReviewOrderSchema.parse({ version: 3 })).toEqual({ version: 3 });
    expect(() => confirmReviewOrderSchema.parse({})).toThrow();
    expect(() => confirmReviewOrderSchema.parse({ version: 1, status: "PENDING_DISPATCH" })).toThrow();

    expect(cancelReviewOrderSchema.parse({
      version: 1,
      cancelType: "DUPLICATE",
      cancelReason: "  与上一张工单重复  ",
    })).toEqual({
      version: 1,
      cancelType: "DUPLICATE",
      cancelReason: "与上一张工单重复",
    });
    expect(() => cancelReviewOrderSchema.parse({ version: 1, cancelType: "DUPLICATE", cancelReason: "短" })).toThrow();
    expect(() => cancelReviewOrderSchema.parse({ version: 1, cancelType: "UNKNOWN", cancelReason: "重复提交" })).toThrow();
    expect(() => cancelReviewOrderSchema.parse({ version: 1, cancelType: "TEST", cancelReason: "x".repeat(501) })).toThrow();
    expect(() => cancelReviewOrderSchema.parse({ version: 1, cancelType: "TEST", cancelReason: "测试", extra: true })).toThrow();
  });

  it("keeps review permission with customer service and administrators only", () => {
    expect(hasPermission("ADMIN", "work-orders:review")).toBe(true);
    expect(hasPermission("CUSTOMER_SERVICE", "work-orders:review")).toBe(true);
    expect(hasPermission("TECHNICIAN", "work-orders:review")).toBe(false);
    expect(hasPermission("WAREHOUSE", "work-orders:review")).toBe(false);
  });

  it("provides labels and unique event actions for review metadata", () => {
    expect(Object.keys(WORK_ORDER_PRIORITY_LABELS)).toEqual([...WORK_ORDER_PRIORITIES]);
    expect(Object.keys(SERVICE_TYPE_LABELS)).toEqual([...SERVICE_TYPES]);
    expect(Object.keys(HANDLING_METHOD_LABELS)).toEqual([...HANDLING_METHODS]);
    expect(Object.keys(WORK_ORDER_CANCEL_TYPE_LABELS)).toEqual([...WORK_ORDER_CANCEL_TYPES]);
    const actions = Object.values(WORK_ORDER_EVENT_ACTIONS);
    expect(new Set(actions).size).toBe(actions.length);
    expect(actions).toEqual(["SERVICE_UPDATE_INFO", "SERVICE_CONFIRM", "SERVICE_CANCEL"]);
  });
});

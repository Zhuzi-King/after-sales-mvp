import { describe, expect, it } from "vitest";
import { getVisibleBackendItem } from "../../src/modules/auth/navigation";
import {
  WORK_ORDER_SOURCE_LABELS,
  WORK_ORDER_STATUSES,
  WORK_ORDER_STATUS_LABELS,
} from "../../src/modules/work-orders/constants";
import { pendingRepairListQuerySchema } from "../../src/modules/work-orders/pending-review-service";

describe("pending repair list query validation", () => {
  it("applies defaults and trims empty filters", () => {
    expect(pendingRepairListQuerySchema.parse({})).toEqual({
      page: 1,
      pageSize: 20,
    });
    expect(pendingRepairListQuerySchema.parse({
      status: "",
      serialNo: "  SN-001  ",
      dateFrom: "2026-12-20",
      dateTo: "2026-12-21",
      page: "2",
      pageSize: "50",
    })).toEqual({
      status: undefined,
      serialNo: "SN-001",
      dateFrom: "2026-12-20",
      dateTo: "2026-12-21",
      page: 2,
      pageSize: 50,
    });
    expect(pendingRepairListQuerySchema.parse({ status: "PENDING_CONFIRM" }).status).toBe("PENDING_CONFIRM");
  });

  it("rejects invalid statuses, dates, date ranges and pagination", () => {
    expect(() => pendingRepairListQuerySchema.parse({ status: "NOT_A_STATUS" })).toThrow();
    expect(() => pendingRepairListQuerySchema.parse({ dateFrom: "2026-02-30" })).toThrow();
    expect(() => pendingRepairListQuerySchema.parse({ dateTo: "2026/12/21" })).toThrow();
    expect(() => pendingRepairListQuerySchema.parse({ dateFrom: "2026-12-22", dateTo: "2026-12-21" })).toThrow();
    expect(() => pendingRepairListQuerySchema.parse({ page: "0" })).toThrow();
    expect(() => pendingRepairListQuerySchema.parse({ pageSize: "101" })).toThrow();
    expect(() => pendingRepairListQuerySchema.parse({ serialNo: "x".repeat(101) })).toThrow();
  });
});

describe("pending repair presentation metadata", () => {
  it("has labels for every frozen work order status and all creation sources", () => {
    expect(Object.keys(WORK_ORDER_STATUS_LABELS)).toEqual([...WORK_ORDER_STATUSES]);
    expect(Object.keys(WORK_ORDER_SOURCE_LABELS)).toEqual(["CUSTOMER_QR", "SERVICE_MANUAL", "TECHNICIAN_MANUAL"]);
    expect(WORK_ORDER_STATUS_LABELS.PENDING_CONFIRM).toBe("待客服确认");
  });

  it("marks the pending repair backend route as implemented for service roles", () => {
    expect(getVisibleBackendItem("CUSTOMER_SERVICE", "/admin/repairs/pending")?.plannedTask).toBeNull();
    expect(getVisibleBackendItem("ADMIN", "/admin/repairs/pending")?.plannedTask).toBeNull();
    expect(getVisibleBackendItem("WAREHOUSE", "/admin/repairs/pending")).toBeNull();
    expect(getVisibleBackendItem("TECHNICIAN", "/admin/repairs/pending")).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { WORK_ORDER_STATUSES, WORK_ORDER_TYPES } from "../../src/modules/work-orders/constants";

describe("frozen work order types", () => {
  it("contains exactly repair, inspection and installation", () => {
    expect(WORK_ORDER_TYPES.map((type) => type.code)).toEqual([
      "REPAIR",
      "INSPECTION",
      "INSTALLATION",
    ]);
  });

  it("contains exactly the frozen shared statuses", () => {
    expect(WORK_ORDER_STATUSES).toEqual([
      "PENDING_CONFIRM",
      "PENDING_DISPATCH",
      "PENDING_ACCEPT",
      "PENDING_VISIT",
      "IN_SERVICE",
      "PENDING_REVIEW",
      "COMPLETED",
      "CANCELLED",
    ]);
  });
});

import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import { assertWorkOrderReviewer } from "../../src/modules/work-orders/access";
import {
  REVIEWABLE_WORK_ORDER_STATUSES,
  SUBMITTABLE_REVIEW_STATUSES,
  WORK_ORDER_ACCEPTANCE_EVENT_ACTIONS,
  approveWorkOrderReviewSchema,
  rejectWorkOrderReviewSchema,
  submitWorkOrderReviewSchema,
} from "../../src/modules/work-orders/acceptance-review-service";

function captureError(run: () => void) {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error("Expected function to throw");
}

describe("work order acceptance review schema and permissions", () => {
  it("defines review statuses and event action codes", () => {
    expect(SUBMITTABLE_REVIEW_STATUSES).toEqual(["IN_SERVICE"]);
    expect(REVIEWABLE_WORK_ORDER_STATUSES).toEqual(["PENDING_REVIEW"]);
    expect(WORK_ORDER_ACCEPTANCE_EVENT_ACTIONS).toEqual({
      submitReview: "TECHNICIAN_SUBMIT_REVIEW",
      approve: "SERVICE_REVIEW_APPROVE",
      reject: "SERVICE_REVIEW_REJECT",
    });
  });

  it("allows only customer service and admin to review work orders", () => {
    expect(() => assertWorkOrderReviewer({ id: "u-admin", role: "ADMIN" })).not.toThrow();
    expect(() => assertWorkOrderReviewer({ id: "u-service", role: "CUSTOMER_SERVICE" })).not.toThrow();
    for (const role of ["TECHNICIAN", "WAREHOUSE"] as const) {
      const error = captureError(() => assertWorkOrderReviewer({ id: `u-${role}`, role }));
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 403, code: "FORBIDDEN" });
    }
  });

  it("validates submit review payloads", () => {
    expect(submitWorkOrderReviewSchema.parse({ version: 0 })).toEqual({ version: 0 });
    expect(submitWorkOrderReviewSchema.parse({ version: 4 })).toEqual({ version: 4 });
    expect(() => submitWorkOrderReviewSchema.parse({})).toThrow();
    expect(() => submitWorkOrderReviewSchema.parse({ version: -1 })).toThrow();
    expect(() => submitWorkOrderReviewSchema.parse({ version: 1.5 })).toThrow();
    expect(() => submitWorkOrderReviewSchema.parse({ version: 4, extra: true })).toThrow();
  });

  it("normalizes optional approval notes and enforces length", () => {
    expect(approveWorkOrderReviewSchema.parse({ version: 5 })).toEqual({ version: 5, note: null });
    expect(approveWorkOrderReviewSchema.parse({ version: 5, note: null })).toEqual({ version: 5, note: null });
    expect(approveWorkOrderReviewSchema.parse({ version: 5, note: "   " })).toEqual({ version: 5, note: null });
    expect(approveWorkOrderReviewSchema.parse({ version: 5, note: "  验收通过  " })).toEqual({
      version: 5,
      note: "验收通过",
    });
    expect(approveWorkOrderReviewSchema.parse({ version: 5, note: "备".repeat(500) }).note)
      .toHaveLength(500);
    expect(() => approveWorkOrderReviewSchema.parse({ version: 5, note: "备".repeat(501) })).toThrow();
    expect(() => approveWorkOrderReviewSchema.parse({ version: 5, note: 123 })).toThrow();
    expect(() => approveWorkOrderReviewSchema.parse({ version: -1, note: null })).toThrow();
    expect(() => approveWorkOrderReviewSchema.parse({ version: 5, extra: true })).toThrow();
  });

  it("requires a trimmed rejection reason between 2 and 500 characters", () => {
    expect(rejectWorkOrderReviewSchema.parse({ version: 5, reason: "  照片不清晰  " })).toEqual({
      version: 5,
      reason: "照片不清晰",
    });
    expect(() => rejectWorkOrderReviewSchema.parse({ version: 5 })).toThrow();
    expect(() => rejectWorkOrderReviewSchema.parse({ version: 5, reason: null })).toThrow();
    expect(() => rejectWorkOrderReviewSchema.parse({ version: 5, reason: "   " })).toThrow();
    expect(() => rejectWorkOrderReviewSchema.parse({ version: 5, reason: "短" })).toThrow();
    expect(rejectWorkOrderReviewSchema.parse({ version: 5, reason: "驳".repeat(500) }).reason)
      .toHaveLength(500);
    expect(() => rejectWorkOrderReviewSchema.parse({ version: 5, reason: "驳".repeat(501) })).toThrow();
    expect(() => rejectWorkOrderReviewSchema.parse({ version: 5, reason: "原因", extra: true })).toThrow();
    expect(() => rejectWorkOrderReviewSchema.parse({ version: 1.5, reason: "驳回原因" })).toThrow();
  });
});

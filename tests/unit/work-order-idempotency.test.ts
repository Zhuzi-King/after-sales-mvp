import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import { duplicateHintFor } from "../../src/modules/work-orders/duplicate-hints";
import {
  assertWorkOrderIdempotencyOwnership,
  workOrderIdempotencyKeySchema,
} from "../../src/modules/work-orders/idempotency";

describe("shared work order idempotency key", () => {
  it("normalizes UUID keys and rejects missing or malformed values", () => {
    expect(workOrderIdempotencyKeySchema.parse(" AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA "))
      .toBe("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    expect(() => workOrderIdempotencyKeySchema.parse("not-a-uuid")).toThrow();
    expect(() => workOrderIdempotencyKeySchema.parse("")).toThrow();
    expect(() => workOrderIdempotencyKeySchema.parse(undefined)).toThrow();
  });

  it("accepts the same source and creator and rejects cross-entry reuse", () => {
    const existing = {
      source: "SERVICE_MANUAL",
      createdBy: "actor-1",
    };
    expect(() => assertWorkOrderIdempotencyOwnership(existing, {
      source: "SERVICE_MANUAL",
      createdBy: "actor-1",
    })).not.toThrow();

    for (const expected of [
      { source: "TECHNICIAN_MANUAL", createdBy: "actor-1" },
      { source: "CUSTOMER_QR", createdBy: null },
      { source: "SERVICE_MANUAL", createdBy: "actor-2" },
    ]) {
      let error: unknown;
      try {
        assertWorkOrderIdempotencyOwnership(existing, expected);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(ApiError);
      expect(error).toMatchObject({ status: 409, code: "IDEMPOTENCY_KEY_CONFLICT" });
    }
  });
});

describe("shared duplicate hint shape", () => {
  it("reports no suspicion for an empty related list", () => {
    expect(duplicateHintFor([])).toEqual({
      suspected: false,
      sameSerialNo: false,
      sameDevice: false,
      relatedOrders: [],
    });
  });

  it("derives suspicion and match flags from traceable related orders", () => {
    const related = [{
      workOrderId: "wo-1",
      orderNo: "WO-20261223-ABC123",
      status: "PENDING_CONFIRM" as const,
      source: "CUSTOMER_QR" as const,
      createdAt: "2026-12-23T10:00:00.000Z",
      matchReasons: ["SAME_SERIAL_NO" as const, "SAME_DEVICE" as const],
    }];
    expect(duplicateHintFor(related)).toEqual({
      suspected: true,
      sameSerialNo: true,
      sameDevice: true,
      relatedOrders: related,
    });
  });
});

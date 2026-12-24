import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import { WORK_ORDER_STATUSES } from "../../src/modules/work-orders/constants";
import {
  WORK_ORDER_STATUS_TRANSITIONS,
  allowedNextWorkOrderStatuses,
  assertWorkOrderTransition,
  canTransitionWorkOrderStatus,
} from "../../src/modules/work-orders/state-machine";
import {
  ACCEPTABLE_WORK_ORDER_STATUSES,
  SERVICE_STARTABLE_WORK_ORDER_STATUSES,
  technicianOperationSchema,
} from "../../src/modules/work-orders/technician-operation-service";

describe("work order state machine", () => {
  it("defines the reviewed status whitelist", () => {
    expect(WORK_ORDER_STATUS_TRANSITIONS).toEqual({
      PENDING_CONFIRM: ["PENDING_DISPATCH", "CANCELLED"],
      PENDING_DISPATCH: ["PENDING_ACCEPT"],
      PENDING_ACCEPT: ["PENDING_VISIT"],
      PENDING_VISIT: ["IN_SERVICE"],
      IN_SERVICE: ["PENDING_REVIEW"],
      PENDING_REVIEW: ["COMPLETED", "IN_SERVICE"],
      COMPLETED: [],
      CANCELLED: [],
    });
    expect(Object.keys(WORK_ORDER_STATUS_TRANSITIONS)).toEqual([...WORK_ORDER_STATUSES]);
  });

  it("allows only whitelisted transitions and keeps terminal states closed", () => {
    expect(allowedNextWorkOrderStatuses("PENDING_ACCEPT")).toEqual(["PENDING_VISIT"]);
    expect(allowedNextWorkOrderStatuses("PENDING_VISIT")).toEqual(["IN_SERVICE"]);
    expect(canTransitionWorkOrderStatus("PENDING_ACCEPT", "PENDING_VISIT")).toBe(true);
    expect(canTransitionWorkOrderStatus("PENDING_VISIT", "IN_SERVICE")).toBe(true);
    expect(canTransitionWorkOrderStatus("PENDING_ACCEPT", "IN_SERVICE")).toBe(false);
    expect(canTransitionWorkOrderStatus("PENDING_VISIT", "PENDING_REVIEW")).toBe(false);
    expect(canTransitionWorkOrderStatus("COMPLETED", "IN_SERVICE")).toBe(false);
    expect(canTransitionWorkOrderStatus("CANCELLED", "PENDING_DISPATCH")).toBe(false);

    let error: unknown;
    try {
      assertWorkOrderTransition("PENDING_ACCEPT", "IN_SERVICE");
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 409, code: "INVALID_WORK_ORDER_STATE" });
  });

  it("validates technician operation payloads and status sets", () => {
    expect(ACCEPTABLE_WORK_ORDER_STATUSES).toEqual(["PENDING_ACCEPT"]);
    expect(SERVICE_STARTABLE_WORK_ORDER_STATUSES).toEqual(["PENDING_VISIT"]);
    expect(technicianOperationSchema.parse({ version: 0 })).toEqual({ version: 0 });
    expect(technicianOperationSchema.parse({ version: 7 })).toEqual({ version: 7 });
    expect(() => technicianOperationSchema.parse({})).toThrow();
    expect(() => technicianOperationSchema.parse({ version: -1 })).toThrow();
    expect(() => technicianOperationSchema.parse({ version: 1.5 })).toThrow();
    expect(() => technicianOperationSchema.parse({ version: 0, extra: true })).toThrow();
  });
});

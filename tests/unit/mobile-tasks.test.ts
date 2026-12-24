import { describe, expect, it } from "vitest";
import {
  CURRENT_TASK_STATUSES,
  MOBILE_TASK_VIEWS,
  getMobileTaskView,
  isActiveCurrentTask,
  isMobileTaskViewKey,
  isRejectedMobileTask,
  parseMobileTaskBucket,
} from "../../src/modules/work-orders/mobile-tasks";

describe("mobile task view definitions", () => {
  it("defines the task board and four role-scoped views", () => {
    expect(MOBILE_TASK_VIEWS.map((view) => view.key)).toEqual([
      "all",
      "accept",
      "visit",
      "service",
      "rejected",
    ]);
    expect(MOBILE_TASK_VIEWS.map((view) => view.href)).toEqual([
      "/m/tasks",
      "/m/tasks/accept",
      "/m/tasks/visit",
      "/m/tasks/service",
      "/m/tasks/rejected",
    ]);
    expect(getMobileTaskView("rejected").label).toBe("验收驳回");
    expect(isMobileTaskViewKey("all")).toBe(true);
    expect(isMobileTaskViewKey("history")).toBe(false);
  });

  it("parses only the four mobile task buckets from routes", () => {
    expect(parseMobileTaskBucket("accept")).toBe("accept");
    expect(parseMobileTaskBucket("visit")).toBe("visit");
    expect(parseMobileTaskBucket("service")).toBe("service");
    expect(parseMobileTaskBucket("rejected")).toBe("rejected");
    expect(parseMobileTaskBucket("all")).toBeNull();
    expect(parseMobileTaskBucket("history")).toBeNull();
    expect(parseMobileTaskBucket("")).toBeNull();
  });
});

describe("mobile task classification", () => {
  it("keeps only current assignee active statuses in current tasks", () => {
    expect(CURRENT_TASK_STATUSES).toEqual([
      "PENDING_ACCEPT",
      "PENDING_VISIT",
      "IN_SERVICE",
      "PENDING_REVIEW",
    ]);
    for (const status of CURRENT_TASK_STATUSES) {
      expect(isActiveCurrentTask({ status, access: "CURRENT_ASSIGNEE" })).toBe(true);
      expect(isActiveCurrentTask({ status, access: "FORMER_ASSIGNEE" })).toBe(false);
    }
    expect(isActiveCurrentTask({ status: "COMPLETED", access: "CURRENT_ASSIGNEE" })).toBe(false);
    expect(isActiveCurrentTask({ status: "CANCELLED", access: "CURRENT_ASSIGNEE" })).toBe(false);
  });

  it("classifies rejected tasks only for in-service orders with a review note", () => {
    expect(isRejectedMobileTask({ status: "IN_SERVICE", reviewNote: "请补充处理说明" })).toBe(true);
    expect(isRejectedMobileTask({ status: "IN_SERVICE", reviewNote: "   " })).toBe(false);
    expect(isRejectedMobileTask({ status: "IN_SERVICE", reviewNote: null })).toBe(false);
    expect(isRejectedMobileTask({ status: "PENDING_REVIEW", reviewNote: "上一次驳回" })).toBe(false);
    expect(isRejectedMobileTask({ status: "COMPLETED", reviewNote: "验收备注" })).toBe(false);
  });
});

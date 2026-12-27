import { describe, expect, it } from "vitest";
import {
  ATTACHMENT_CATEGORY_LABELS,
  workOrderEventActionLabel,
} from "../../src/modules/work-orders/detail";
import {
  detailFeeText,
  detailHandlingMethodText,
  detailServiceTypeText,
  displayText,
} from "../../src/modules/work-orders/detail-display";

describe("work order detail field display", () => {
  it("shows explicit empty text for missing text fields", () => {
    expect(displayText(null)).toBe("未填写");
    expect(displayText(undefined)).toBe("未填写");
    expect(displayText("   ")).toBe("未填写");
    expect(displayText("  内容  ")).toBe("内容");
  });

  it("applies repair, inspection and installation rules to service type", () => {
    expect(detailServiceTypeText("REPAIR", "IN_WARRANTY")).toBe("保内");
    expect(detailServiceTypeText("REPAIR", "OUT_OF_WARRANTY")).toBe("保外");
    expect(detailServiceTypeText("REPAIR", null)).toBe("未填写");
    expect(detailServiceTypeText("INSPECTION", null)).toBe("不适用");
    expect(detailServiceTypeText("INSPECTION", "IN_WARRANTY")).toBe("不适用");
    expect(detailServiceTypeText("INSTALLATION", null)).toBe("不适用");
  });

  it("distinguishes unpaid, free, empty and not-applicable fees", () => {
    expect(detailFeeText("REPAIR", "120.50")).toBe("¥120.50");
    expect(detailFeeText("INSTALLATION", "0.00")).toBe("¥0.00（免费）");
    expect(detailFeeText("REPAIR", null)).toBe("未填写");
    expect(detailFeeText("INSTALLATION", null)).toBe("未填写");
    expect(detailFeeText("INSPECTION", null)).toBe("不适用");
  });

  it("shows handling methods and empty handling method explicitly", () => {
    expect(detailHandlingMethodText("ONSITE")).toBe("现场处理");
    expect(detailHandlingMethodText("REMOTE")).toBe("远程处理");
    expect(detailHandlingMethodText("OTHER")).toBe("其他");
    expect(detailHandlingMethodText(null)).toBe("未填写");
  });

  it("maps known event actions and attachment categories with safe fallbacks", () => {
    expect(workOrderEventActionLabel("CUSTOMER_SUBMIT")).toBe("客户提交报修");
    expect(workOrderEventActionLabel("SERVICE_CONFIRM")).toBe("客服确认进入待分派");
    expect(workOrderEventActionLabel("SERVICE_CREATE_MANUAL")).toBe("客服手工建单");
    expect(workOrderEventActionLabel("TECHNICIAN_CREATE_SELF_ASSIGNED")).toBe("维修员自助建单（自动指派本人）");
    expect(workOrderEventActionLabel("SERVICE_DISPATCH")).toBe("客服分派工单");
    expect(workOrderEventActionLabel("SERVICE_REASSIGN")).toBe("客服改派工单");
    expect(workOrderEventActionLabel("TECHNICIAN_ACCEPT")).toBe("维修员接单");
    expect(workOrderEventActionLabel("TECHNICIAN_START_SERVICE")).toBe("维修员到场并开始服务");
    expect(workOrderEventActionLabel("TECHNICIAN_SUBMIT_REVIEW")).toBe("维修员提交验收");
    expect(workOrderEventActionLabel("SERVICE_REVIEW_APPROVE")).toBe("客服验收通过并完成工单");
    expect(workOrderEventActionLabel("SERVICE_REVIEW_REJECT")).toBe("客服验收驳回并退回服务中");
    expect(workOrderEventActionLabel("FUTURE_ACTION")).toBe("FUTURE_ACTION");
    expect(ATTACHMENT_CATEGORY_LABELS).toEqual({
      REPORT: "报修照片",
      SERVICE: "服务照片",
      PART_IMAGE: "配件图片",
      OTHER: "其他附件",
    });
  });
});

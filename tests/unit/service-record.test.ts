import { describe, expect, it } from "vitest";
import { ApiError } from "../../src/lib/api";
import {
  SERVICE_RESULTS,
  saveServiceRecordDraftSchema,
  saveServiceRecordSchema,
  serviceRecordNotesLabel,
  serviceResultLabel,
  validateServiceRecordContent,
} from "../../src/modules/work-orders/service-record";

function apiError(action: () => void) {
  try {
    action();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    return error as ApiError;
  }
  throw new Error("Expected an ApiError");
}

describe("service record validation and labels", () => {
  it("validates save payloads and normalizes optional text fields", () => {
    expect(SERVICE_RESULTS).toEqual(["COMPLETED", "NOT_COMPLETED"]);
    expect(saveServiceRecordSchema.parse({
      version: 2,
      result: "COMPLETED",
      actualFault: "  电源故障  ",
      solution: "  更换电源  ",
      notes: "",
    })).toEqual({
      version: 2,
      result: "COMPLETED",
      actualFault: "电源故障",
      solution: "更换电源",
      notes: null,
    });
    expect(saveServiceRecordSchema.parse({
      version: 0,
      result: "NOT_COMPLETED",
    })).toEqual({
      version: 0,
      result: "NOT_COMPLETED",
      actualFault: null,
      solution: null,
      notes: null,
    });
    expect(() => saveServiceRecordSchema.parse({ version: 0, result: "OTHER" })).toThrow();
    expect(() => saveServiceRecordSchema.parse({ result: "COMPLETED" })).toThrow();
    expect(() => saveServiceRecordSchema.parse({ version: -1, result: "COMPLETED" })).toThrow();
    expect(() => saveServiceRecordSchema.parse({ version: 0, result: "COMPLETED", extra: true })).toThrow();
  });

  it("accepts an optional idempotency key and rejects malformed keys", () => {
    const key = "9e02c3eb-73a6-4d8f-98bd-1f8c45f3e0aa";
    expect(saveServiceRecordSchema.parse({
      version: 3,
      result: "COMPLETED",
      actualFault: "电源故障",
      solution: "更换电源",
      idempotencyKey: key,
    })).toMatchObject({ version: 3, idempotencyKey: key });
    expect(() => saveServiceRecordSchema.parse({
      version: 3,
      result: "COMPLETED",
      idempotencyKey: "not-a-uuid",
    })).toThrow();
  });

  it("validates partial draft payloads with revision and work order version guards", () => {
    expect(saveServiceRecordDraftSchema.parse({
      clientRevision: 2,
      workOrderVersion: 5,
      result: null,
      actualFault: " ",
      solution: null,
      notes: "  现场处理中  ",
    })).toEqual({
      clientRevision: 2,
      workOrderVersion: 5,
      result: null,
      actualFault: null,
      solution: null,
      notes: "现场处理中",
    });
    expect(saveServiceRecordDraftSchema.parse({
      clientRevision: 1,
      workOrderVersion: 0,
      result: "COMPLETED",
      actualFault: "",
      solution: "",
      notes: "",
    })).toMatchObject({ result: "COMPLETED", actualFault: null, solution: null, notes: null });
    expect(() => saveServiceRecordDraftSchema.parse({
      clientRevision: 0,
      workOrderVersion: 5,
      result: null,
      actualFault: null,
      solution: null,
      notes: null,
    })).toThrow();
    expect(() => saveServiceRecordDraftSchema.parse({
      clientRevision: 1,
      workOrderVersion: 0,
      result: null,
      actualFault: "长".repeat(2001),
      solution: null,
      notes: null,
    })).toThrow();
    expect(() => saveServiceRecordDraftSchema.parse({
      clientRevision: 1,
      result: null,
      actualFault: null,
      solution: null,
      notes: null,
    })).toThrow();
  });

  it("requires actual fault and solution for repair orders", () => {
    const missing = apiError(() => validateServiceRecordContent("REPAIR", {
      result: "COMPLETED",
      actualFault: " ",
      solution: null,
      notes: "备注",
    }));
    expect(missing.status).toBe(400);
    expect(missing.code).toBe("SERVICE_RECORD_INVALID");
    expect(missing.message).toContain("实际故障");
    expect(missing.message).toContain("解决方案");

    expect(validateServiceRecordContent("REPAIR", {
      result: "COMPLETED",
      actualFault: " 实际故障 ",
      solution: " 解决方案 ",
      notes: " ",
    })).toEqual({
      result: "COMPLETED",
      actualFault: "实际故障",
      solution: "解决方案",
      notes: null,
    });
  });

  it("requires reason and follow-up notes when any type is not completed", () => {
    for (const orderType of ["REPAIR", "INSPECTION", "INSTALLATION"] as const) {
      const missing = apiError(() => validateServiceRecordContent(orderType, {
        result: "NOT_COMPLETED",
        actualFault: orderType === "REPAIR" ? "实际故障" : null,
        solution: orderType === "REPAIR" ? "解决方案" : null,
        notes: "  ",
      }));
      expect(missing.status).toBe(400);
      expect(missing.message).toContain("未完成原因和后续建议");
    }
    expect(validateServiceRecordContent("REPAIR", {
      result: "NOT_COMPLETED",
      actualFault: "现场无法修复",
      solution: "已做临时处理",
      notes: "需返厂并补发配件",
    })).toMatchObject({ result: "NOT_COMPLETED", notes: "需返厂并补发配件" });
  });

  it("uses task notes for inspection and installation instead of repair fields", () => {
    for (const orderType of ["INSPECTION", "INSTALLATION"] as const) {
      const missing = apiError(() => validateServiceRecordContent(orderType, {
        result: "COMPLETED",
        actualFault: null,
        solution: null,
        notes: null,
      }));
      expect(missing.status).toBe(400);
      expect(missing.message).toContain(orderType === "INSPECTION" ? "巡检结果" : "安装情况");

      const invalidRepairFields = apiError(() => validateServiceRecordContent(orderType, {
        result: "COMPLETED",
        actualFault: "实际故障",
        solution: "解决方案",
        notes: "任务结果",
      }));
      expect(invalidRepairFields.status).toBe(400);
      expect(invalidRepairFields.message).toContain("不适用实际故障与解决方案");

      expect(validateServiceRecordContent(orderType, {
        result: "COMPLETED",
        actualFault: null,
        solution: null,
        notes: " 任务结果已登记 ",
      })).toEqual({
        result: "COMPLETED",
        actualFault: null,
        solution: null,
        notes: "任务结果已登记",
      });
    }
  });

  it("maps result and notes labels by order type", () => {
    expect(serviceResultLabel("REPAIR", "COMPLETED")).toBe("已修复");
    expect(serviceResultLabel("INSPECTION", "COMPLETED")).toBe("巡检完成");
    expect(serviceResultLabel("INSTALLATION", "COMPLETED")).toBe("安装完成");
    expect(serviceResultLabel("REPAIR", "NOT_COMPLETED")).toBe("未完成");
    expect(serviceResultLabel("INSPECTION", "NOT_COMPLETED")).toBe("未完成");

    expect(serviceRecordNotesLabel("REPAIR", "COMPLETED")).toBe("备注");
    expect(serviceRecordNotesLabel("INSPECTION", "COMPLETED")).toBe("巡检结果");
    expect(serviceRecordNotesLabel("INSTALLATION", "COMPLETED")).toBe("安装情况");
    expect(serviceRecordNotesLabel("REPAIR", "NOT_COMPLETED")).toBe("未完成原因与后续建议");
    expect(serviceRecordNotesLabel("INSPECTION", "NOT_COMPLETED")).toBe("未完成原因与后续建议");
  });
});

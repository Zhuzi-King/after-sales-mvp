import { describe, expect, it } from "vitest";
import {
  formatWorkOrderReportCsv,
  workOrderReportQuerySchema,
  workOrderReportRangeLabel,
  type WorkOrderReport,
} from "../../src/modules/reports/work-order-report";

describe("work order report query and CSV formatting", () => {
  it("validates optional date ranges strictly", () => {
    expect(workOrderReportQuerySchema.parse({})).toEqual({
      dateFrom: undefined,
      dateTo: undefined,
    });
    expect(workOrderReportQuerySchema.parse({
      dateFrom: " 2026-12-20 ",
      dateTo: "2026-12-21",
    })).toEqual({
      dateFrom: "2026-12-20",
      dateTo: "2026-12-21",
    });
    expect(workOrderReportQuerySchema.parse({ dateFrom: "", dateTo: "   " })).toEqual({
      dateFrom: undefined,
      dateTo: undefined,
    });
    expect(() => workOrderReportQuerySchema.parse({ dateFrom: "2026-02-30" })).toThrow();
    expect(() => workOrderReportQuerySchema.parse({ dateTo: "2026/12/21" })).toThrow();
    expect(() => workOrderReportQuerySchema.parse({ dateFrom: "2026-12-22", dateTo: "2026-12-21" })).toThrow();
    expect(() => workOrderReportQuerySchema.parse({ dateFrom: "2026-12-21", extra: "x" })).toThrow();
  });

  it("formats human-readable date range labels", () => {
    expect(workOrderReportRangeLabel({ dateFrom: null, dateTo: null })).toBe("全部日期");
    expect(workOrderReportRangeLabel({ dateFrom: "2026-12-20", dateTo: null })).toBe("2026-12-20 起");
    expect(workOrderReportRangeLabel({ dateFrom: null, dateTo: "2026-12-21" })).toBe("截至 2026-12-21");
    expect(workOrderReportRangeLabel({
      dateFrom: "2026-12-20",
      dateTo: "2026-12-21",
    })).toBe("2026-12-20 至 2026-12-21");
  });

  it("serializes all report dimensions into UTF-8-safe CSV rows", () => {
    const report: WorkOrderReport = {
      generatedAt: "2026-12-27T09:00:00.000Z",
      filters: { dateFrom: "2026-12-20", dateTo: "2026-12-21" },
      total: 2,
      byStatus: [
        { status: "IN_SERVICE", label: "服务中", count: 1 },
        { status: "COMPLETED", label: "已完成", count: 1 },
      ],
      bySource: [
        { source: "CUSTOMER_QR", label: "扫码报修", count: 2 },
        { source: "SERVICE_MANUAL", label: "客服手工建单", count: 0 },
      ],
      byAssignee: [
        { assigneeId: "u1", label: "张,三（\"tech\"，内部）", username: "tech", workerType: "INTERNAL", count: 1 },
        { assigneeId: null, label: "未分派", username: null, workerType: null, count: 1 },
      ],
      byStore: [
        {
          storeId: "s1",
          label: "门店 A（S1，客户 \"甲\"）",
          storeCode: "S1",
          customerName: "客户 \"甲\"",
          count: 2,
        },
      ],
    };
    const csv = formatWorkOrderReportCsv(report);
    expect(csv.startsWith("\uFEFF")).toBe(false);
    expect(csv.endsWith("\r\n")).toBe(true);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe("日期范围,统计维度,分组,数量");
    expect(lines).toContain("2026-12-20 至 2026-12-21,状态,服务中,1");
    expect(lines).toContain("2026-12-20 至 2026-12-21,来源,扫码报修,2");
    expect(lines).toContain("2026-12-20 至 2026-12-21,人员,\"张,三（\"\"tech\"\"，内部）\",1");
    expect(lines).toContain("2026-12-20 至 2026-12-21,人员,未分派,1");
    expect(lines).toContain("2026-12-20 至 2026-12-21,门店,\"门店 A（S1，客户 \"\"甲\"\"）\",2");
  });
});

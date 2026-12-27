import { z } from "zod";
import {
  WORK_ORDER_STATUSES,
  WORK_ORDER_STATUS_LABELS,
  type WorkOrderSourceCode,
  type WorkOrderStatus,
} from "../work-orders/constants";

function isValidDateOnly(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const optionalDateOnly = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式必须为 YYYY-MM-DD")
    .refine(isValidDateOnly, "日期必须为有效日期")
    .optional(),
);

export const workOrderReportQuerySchema = z.object({
  dateFrom: optionalDateOnly,
  dateTo: optionalDateOnly,
}).strict().superRefine((value, context) => {
  if (value.dateFrom && value.dateTo && value.dateTo < value.dateFrom) {
    context.addIssue({
      code: "custom",
      path: ["dateTo"],
      message: "结束日期不能早于开始日期",
    });
  }
});

export type WorkOrderReportQuery = z.infer<typeof workOrderReportQuerySchema>;

export type WorkOrderReportStatusRow = {
  status: WorkOrderStatus;
  label: string;
  count: number;
};

export type WorkOrderReportSourceRow = {
  source: WorkOrderSourceCode;
  label: string;
  count: number;
};

export type WorkOrderReportAssigneeRow = {
  assigneeId: string | null;
  label: string;
  username: string | null;
  workerType: "INTERNAL" | "OUTSOURCED" | null;
  count: number;
};

export type WorkOrderReportStoreRow = {
  storeId: string | null;
  label: string;
  storeCode: string | null;
  customerName: string | null;
  count: number;
};

export type WorkOrderReport = {
  generatedAt: string;
  filters: {
    dateFrom: string | null;
    dateTo: string | null;
  };
  total: number;
  byStatus: WorkOrderReportStatusRow[];
  bySource: WorkOrderReportSourceRow[];
  byAssignee: WorkOrderReportAssigneeRow[];
  byStore: WorkOrderReportStoreRow[];
};

export const WORK_ORDER_SOURCE_ORDER: readonly WorkOrderSourceCode[] = [
  "CUSTOMER_QR",
  "SERVICE_MANUAL",
  "TECHNICIAN_MANUAL",
];

export function workOrderReportRangeLabel(filters: WorkOrderReport["filters"]) {
  if (filters.dateFrom && filters.dateTo) return `${filters.dateFrom} 至 ${filters.dateTo}`;
  if (filters.dateFrom) return `${filters.dateFrom} 起`;
  if (filters.dateTo) return `截至 ${filters.dateTo}`;
  return "全部日期";
}

function csvCell(value: string | number | null) {
  const text = value === null ? "" : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll("\"", "\"\"")}"`;
  }
  return text;
}

export function formatWorkOrderReportCsv(report: WorkOrderReport): string {
  const range = workOrderReportRangeLabel(report.filters);
  const rows: Array<Array<string | number | null>> = [
    ["日期范围", "统计维度", "分组", "数量"],
  ];
  for (const row of report.byStatus) rows.push([range, "状态", row.label, row.count]);
  for (const row of report.bySource) rows.push([range, "来源", row.label, row.count]);
  for (const row of report.byAssignee) rows.push([range, "人员", row.label, row.count]);
  for (const row of report.byStore) rows.push([range, "门店", row.label, row.count]);
  return `${rows.map((row) => row.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export function emptyWorkOrderReportStatusRows(): WorkOrderReportStatusRow[] {
  return WORK_ORDER_STATUSES.map((status) => ({
    status,
    label: WORK_ORDER_STATUS_LABELS[status],
    count: 0,
  }));
}

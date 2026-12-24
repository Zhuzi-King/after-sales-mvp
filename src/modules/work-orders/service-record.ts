import { z } from "zod";
import { ApiError } from "../../lib/api";

export const SERVICE_RESULTS = ["COMPLETED", "NOT_COMPLETED"] as const;
export type ServiceResultCode = (typeof SERVICE_RESULTS)[number];
export type ServiceRecordOrderType = "REPAIR" | "INSPECTION" | "INSTALLATION";

export type ServiceRecordContentInput = {
  result: ServiceResultCode;
  actualFault: string | null;
  solution: string | null;
  notes: string | null;
};

export function serviceResultLabel(orderType: ServiceRecordOrderType, result: ServiceResultCode) {
  if (result === "NOT_COMPLETED") return "未完成";
  if (orderType === "REPAIR") return "已修复";
  if (orderType === "INSPECTION") return "巡检完成";
  return "安装完成";
}

export function serviceRecordNotesLabel(
  orderType: ServiceRecordOrderType,
  result: ServiceResultCode | "" | null,
) {
  if (result === "NOT_COMPLETED") return "未完成原因与后续建议";
  if (orderType === "REPAIR") return "备注";
  if (orderType === "INSPECTION") return "巡检结果";
  return "安装情况";
}

function trimmedOrNull(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}

export function validateServiceRecordContent(
  orderType: ServiceRecordOrderType,
  input: ServiceRecordContentInput,
): ServiceRecordContentInput {
  const actualFault = trimmedOrNull(input.actualFault);
  const solution = trimmedOrNull(input.solution);
  const notes = trimmedOrNull(input.notes);
  const issues: string[] = [];

  if (orderType === "REPAIR") {
    if (!actualFault) issues.push("维修工单必须填写实际故障");
    if (!solution) issues.push("维修工单必须填写解决方案");
    if (input.result === "NOT_COMPLETED" && !notes) {
      issues.push("服务未完成，必须填写未完成原因和后续建议");
    }
  } else {
    if (actualFault || solution) {
      issues.push("巡检和安装工单不适用实际故障与解决方案");
    }
    if (!notes) {
      if (input.result === "NOT_COMPLETED") {
        issues.push("服务未完成，必须填写未完成原因和后续建议");
      } else {
        issues.push(orderType === "INSPECTION" ? "巡检工单必须填写巡检结果" : "安装工单必须填写安装情况");
      }
    }
  }

  if (issues.length > 0) {
    throw new ApiError(400, "SERVICE_RECORD_INVALID", issues.join("；"));
  }

  return {
    result: input.result,
    actualFault: orderType === "REPAIR" ? actualFault : null,
    solution: orderType === "REPAIR" ? solution : null,
    notes,
  };
}

const optionalText = (max: number, label: string) => z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z.union([
    z.literal(""),
    z.string().max(max, `${label}不能超过 ${max} 个字符`),
  ]).nullable().optional(),
).transform((value): string | null => (value ? value : null));

export const saveServiceRecordSchema = z.object({
  version: z.number().int().min(0),
  result: z.enum(SERVICE_RESULTS),
  actualFault: optionalText(2000, "实际故障"),
  solution: optionalText(2000, "解决方案"),
  notes: optionalText(2000, "服务说明"),
  idempotencyKey: z.uuid().optional(),
}).strict();

const draftText = (max: number, label: string) => z.preprocess(
  (value) => (typeof value === "string" ? value.trim() : value),
  z.union([
    z.literal(""),
    z.string().max(max, `${label}不能超过 ${max} 个字符`),
    z.null(),
  ]),
).transform((value): string | null => (value ? value : null));

export const saveServiceRecordDraftSchema = z.object({
  clientRevision: z.number().int().min(1),
  workOrderVersion: z.number().int().min(0),
  result: z.enum(SERVICE_RESULTS).nullable(),
  actualFault: draftText(2000, "实际故障"),
  solution: draftText(2000, "解决方案"),
  notes: draftText(2000, "服务说明"),
}).strict();

export type ServiceRecordDraftContent = {
  result: ServiceResultCode | null;
  actualFault: string | null;
  solution: string | null;
  notes: string | null;
};

export type ServiceRecordDraftView = ServiceRecordDraftContent & {
  clientRevision: number;
  workOrderVersion: number;
  updatedAt: string;
};

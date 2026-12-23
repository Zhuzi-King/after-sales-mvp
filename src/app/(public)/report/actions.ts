"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { ApiError } from "@/lib/api";
import { logger } from "@/lib/logger";
import { getPublicUploadConfig } from "@/modules/attachments/public-upload-config";
import { enforcePublicReportSubmissionRateLimit } from "@/modules/attachments/public-upload-service";
import {
  PUBLIC_REPORT_FORM_FIELDS,
  publicReportSubmissionSchema,
  type PublicReportFormField,
} from "@/modules/work-orders/public-report";
import { createPublicRepairOrder } from "@/modules/work-orders/public-report-service";
import type { PublicReportFormState } from "./form-state";

const formFields = new Set<string>(PUBLIC_REPORT_FORM_FIELDS);

export async function submitPublicReport(
  _previousState: PublicReportFormState,
  formData: FormData,
): Promise<PublicReportFormState> {
  const raw: Record<string, unknown> = {};
  for (const field of PUBLIC_REPORT_FORM_FIELDS) {
    const value = formData.get(field);
    raw[field] = typeof value === "string" ? value : "";
  }
  if (formData.has("orderType")) {
    raw.orderType = formData.get("orderType");
  }
  const idempotencyKey = formData.get("idempotencyKey");
  raw.idempotencyKey = typeof idempotencyKey === "string" ? idempotencyKey : "";
  raw.uploadTokens = formData.getAll("uploadTokens");

  const result = publicReportSubmissionSchema.safeParse(raw);
  if (!result.success) {
    const fieldErrors: Partial<Record<PublicReportFormField | "orderType", string>> = {};
    let generalMessage: string | undefined;
    for (const issue of result.error.issues) {
      const key = issue.path[0];
      if (typeof key === "string" && formFields.has(key)) {
        fieldErrors[key as PublicReportFormField] ??= issue.message;
      } else {
        generalMessage ??= issue.message;
      }
    }
    return {
      status: "invalid",
      message: generalMessage ?? "请检查标红的表单项后再试。",
      fieldErrors,
    };
  }

  let orderNo: string;
  try {
    const requestHeaders = await headers();
    await enforcePublicReportSubmissionRateLimit(requestHeaders, getPublicUploadConfig());
    const created = await createPublicRepairOrder(result.data);
    orderNo = created.orderNo;
  } catch (error) {
    if (error instanceof ApiError) {
      return { status: "error", message: error.message, fieldErrors: {} };
    }
    logger.error({ err: error }, "public report submission failed");
    return { status: "error", message: "报修提交失败，请稍后重试或联系售后人员。", fieldErrors: {} };
  }

  redirect(`/report/success?orderNo=${encodeURIComponent(orderNo)}`);
}

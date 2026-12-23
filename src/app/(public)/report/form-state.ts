import type { PublicReportFormField } from "@/modules/work-orders/public-report";

export type PublicReportFormState = {
  status: "idle" | "invalid" | "validated";
  message: string | null;
  fieldErrors: Partial<Record<PublicReportFormField | "orderType", string>>;
  orderType?: "REPAIR";
};

export const INITIAL_PUBLIC_REPORT_FORM_STATE: PublicReportFormState = {
  status: "idle",
  message: null,
  fieldErrors: {},
};

import type { PublicReportFormField } from "@/modules/work-orders/public-report";

export type PublicReportFormState = {
  status: "idle" | "invalid" | "error";
  message: string | null;
  fieldErrors: Partial<Record<PublicReportFormField | "orderType", string>>;
};

export const INITIAL_PUBLIC_REPORT_FORM_STATE: PublicReportFormState = {
  status: "idle",
  message: null,
  fieldErrors: {},
};

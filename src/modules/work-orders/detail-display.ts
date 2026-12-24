import {
  HANDLING_METHOD_LABELS,
  SERVICE_TYPE_LABELS,
  type HandlingMethodCode,
  type ServiceTypeCode,
} from "./constants";
import type { WorkOrderDetailTypeCode } from "./detail";

export const EMPTY_FIELD_TEXT = "未填写";
export const NOT_APPLICABLE_TEXT = "不适用";

export function displayText(value: string | null | undefined) {
  const trimmed = value?.trim();
  return trimmed ? trimmed : EMPTY_FIELD_TEXT;
}

export function detailServiceTypeText(
  orderType: WorkOrderDetailTypeCode,
  serviceType: ServiceTypeCode | null,
) {
  if (orderType !== "REPAIR") return NOT_APPLICABLE_TEXT;
  return serviceType ? SERVICE_TYPE_LABELS[serviceType] : EMPTY_FIELD_TEXT;
}

export function detailFeeText(
  orderType: WorkOrderDetailTypeCode,
  feeAmount: string | null,
) {
  if (feeAmount === null) {
    return orderType === "INSPECTION" ? NOT_APPLICABLE_TEXT : EMPTY_FIELD_TEXT;
  }
  return Number(feeAmount) === 0 ? `¥${feeAmount}（免费）` : `¥${feeAmount}`;
}

export function detailHandlingMethodText(handlingMethod: HandlingMethodCode | null) {
  return handlingMethod ? HANDLING_METHOD_LABELS[handlingMethod] : EMPTY_FIELD_TEXT;
}

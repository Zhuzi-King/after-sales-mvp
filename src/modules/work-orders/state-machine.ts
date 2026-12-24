import { ApiError } from "../../lib/api";
import type { WorkOrderStatus } from "./constants";

export const WORK_ORDER_STATUS_TRANSITIONS: Record<WorkOrderStatus, readonly WorkOrderStatus[]> = {
  PENDING_CONFIRM: ["PENDING_DISPATCH", "CANCELLED"],
  PENDING_DISPATCH: ["PENDING_ACCEPT"],
  PENDING_ACCEPT: ["PENDING_VISIT"],
  PENDING_VISIT: ["IN_SERVICE"],
  IN_SERVICE: ["PENDING_REVIEW"],
  PENDING_REVIEW: ["COMPLETED", "IN_SERVICE"],
  COMPLETED: [],
  CANCELLED: [],
};

export function allowedNextWorkOrderStatuses(status: WorkOrderStatus): readonly WorkOrderStatus[] {
  return WORK_ORDER_STATUS_TRANSITIONS[status];
}

export function canTransitionWorkOrderStatus(from: WorkOrderStatus, to: WorkOrderStatus) {
  return WORK_ORDER_STATUS_TRANSITIONS[from].includes(to);
}

export function assertWorkOrderTransition(from: WorkOrderStatus, to: WorkOrderStatus) {
  if (!canTransitionWorkOrderStatus(from, to)) {
    throw new ApiError(409, "INVALID_WORK_ORDER_STATE", "当前工单状态不允许此操作");
  }
}

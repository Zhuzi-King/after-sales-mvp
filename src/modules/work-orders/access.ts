import { ApiError } from "../../lib/api";
import { assertPermission, type PolicyUser } from "../auth/permissions";
import type { WorkOrderStatus } from "./constants";

export type WorkOrderAccessRecord = {
  assigneeId: string | null;
  previousAssigneeIds?: readonly string[];
  status: WorkOrderStatus;
};

export type WorkOrderAccess =
  | "ALL"
  | "CURRENT_ASSIGNEE"
  | "FORMER_ASSIGNEE"
  | "PART_SUMMARY";

export function getWorkOrderAccess(
  user: PolicyUser,
  record: WorkOrderAccessRecord,
): WorkOrderAccess | null {
  if (user.role === "ADMIN" || user.role === "CUSTOMER_SERVICE") return "ALL";
  if (user.role === "WAREHOUSE") return "PART_SUMMARY";
  if (record.assigneeId === user.id) return "CURRENT_ASSIGNEE";
  if (record.previousAssigneeIds?.includes(user.id)) return "FORMER_ASSIGNEE";
  return null;
}

export function assertWorkOrderReadAccess(
  user: PolicyUser,
  record: WorkOrderAccessRecord,
): WorkOrderAccess {
  assertPermission(
    user,
    user.role === "WAREHOUSE" ? "work-orders:read-part-summary" : "work-orders:read",
  );
  const access = getWorkOrderAccess(user, record);
  if (!access) {
    throw new ApiError(403, "WORK_ORDER_OUT_OF_SCOPE", "该工单不在你的数据范围内");
  }
  return access;
}

export function assertWorkOrderDispatcher(user: PolicyUser) {
  assertPermission(user, "work-orders:dispatch");
  if (user.role !== "ADMIN" && user.role !== "CUSTOMER_SERVICE") {
    throw new ApiError(403, "FORBIDDEN", "仅客服或管理员可以分派或改派工单");
  }
}

export function assertWorkOrderReviewer(user: PolicyUser) {
  assertPermission(user, "work-orders:review");
  if (user.role !== "ADMIN" && user.role !== "CUSTOMER_SERVICE") {
    throw new ApiError(403, "FORBIDDEN", "仅客服或管理员可以验收工单");
  }
}

export function assertManualWorkOrderCreator(user: PolicyUser) {
  assertPermission(user, "work-orders:create");
  if (user.role !== "ADMIN" && user.role !== "CUSTOMER_SERVICE") {
    throw new ApiError(403, "FORBIDDEN", "仅客服或管理员可以手工创建工单");
  }
}

export function assertTechnicianSelfWorkOrderCreator(user: PolicyUser) {
  assertPermission(user, "work-orders:create");
  if (user.role !== "TECHNICIAN") {
    throw new ApiError(403, "FORBIDDEN", "仅维修人员可以使用移动自助建单");
  }
}

export function assertWorkOrderStatus(
  status: WorkOrderStatus,
  allowedStatuses: readonly WorkOrderStatus[],
) {
  if (!allowedStatuses.includes(status)) {
    throw new ApiError(409, "INVALID_WORK_ORDER_STATE", "当前工单状态不允许此操作");
  }
}

export function assertWorkOrderOperation(
  user: PolicyUser,
  record: WorkOrderAccessRecord,
  allowedStatuses: readonly WorkOrderStatus[],
) {
  assertPermission(user, "work-orders:operate");
  const access = getWorkOrderAccess(user, record);
  if (access === "FORMER_ASSIGNEE") {
    throw new ApiError(403, "WORK_ORDER_READ_ONLY", "改派后你只能查看该工单");
  }
  if (access !== "CURRENT_ASSIGNEE") {
    throw new ApiError(403, "WORK_ORDER_OUT_OF_SCOPE", "只有当前负责人可以操作该工单");
  }
  assertWorkOrderStatus(record.status, allowedStatuses);
}

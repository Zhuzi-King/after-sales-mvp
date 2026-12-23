export const WORK_ORDER_TYPES = [
  { code: "REPAIR", label: "维修工单" },
  { code: "INSPECTION", label: "巡检工单" },
  { code: "INSTALLATION", label: "安装工单" },
] as const;

export const WORK_ORDER_STATUSES = [
  "PENDING_CONFIRM",
  "PENDING_DISPATCH",
  "PENDING_ACCEPT",
  "PENDING_VISIT",
  "IN_SERVICE",
  "PENDING_REVIEW",
  "COMPLETED",
  "CANCELLED",
] as const;

export type WorkOrderStatus = (typeof WORK_ORDER_STATUSES)[number];

export const WORK_ORDER_STATUS_LABELS: Record<WorkOrderStatus, string> = {
  PENDING_CONFIRM: "待客服确认",
  PENDING_DISPATCH: "待分派",
  PENDING_ACCEPT: "待接单",
  PENDING_VISIT: "待上门",
  IN_SERVICE: "服务中",
  PENDING_REVIEW: "待验收",
  COMPLETED: "已完成",
  CANCELLED: "已取消",
};

export type WorkOrderSourceCode = "CUSTOMER_QR" | "SERVICE_MANUAL" | "TECHNICIAN_MANUAL";

export const WORK_ORDER_SOURCE_LABELS: Record<WorkOrderSourceCode, string> = {
  CUSTOMER_QR: "扫码报修",
  SERVICE_MANUAL: "客服手工建单",
  TECHNICIAN_MANUAL: "维修员自助建单",
};

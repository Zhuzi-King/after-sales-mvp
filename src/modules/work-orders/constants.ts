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

export const WORK_ORDER_PRIORITIES = ["LOW", "NORMAL", "HIGH", "URGENT"] as const;

export type WorkOrderPriorityCode = (typeof WORK_ORDER_PRIORITIES)[number];

export const WORK_ORDER_PRIORITY_LABELS: Record<WorkOrderPriorityCode, string> = {
  LOW: "低",
  NORMAL: "普通",
  HIGH: "高",
  URGENT: "紧急",
};

export const SERVICE_TYPES = ["IN_WARRANTY", "OUT_OF_WARRANTY"] as const;

export type ServiceTypeCode = (typeof SERVICE_TYPES)[number];

export const SERVICE_TYPE_LABELS: Record<ServiceTypeCode, string> = {
  IN_WARRANTY: "保内",
  OUT_OF_WARRANTY: "保外",
};

export const HANDLING_METHODS = ["ONSITE", "REMOTE", "OTHER"] as const;

export type HandlingMethodCode = (typeof HANDLING_METHODS)[number];

export const HANDLING_METHOD_LABELS: Record<HandlingMethodCode, string> = {
  ONSITE: "现场处理",
  REMOTE: "远程处理",
  OTHER: "其他",
};

export const WORK_ORDER_CANCEL_TYPES = ["DUPLICATE", "INVALID", "TEST", "OTHER"] as const;

export type WorkOrderCancelTypeCode = (typeof WORK_ORDER_CANCEL_TYPES)[number];

export const WORK_ORDER_CANCEL_TYPE_LABELS: Record<WorkOrderCancelTypeCode, string> = {
  DUPLICATE: "重复工单",
  INVALID: "无效或错误报修",
  TEST: "测试提交",
  OTHER: "其他",
};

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

import type { WorkOrderStatus, WorkOrderPriorityCode } from "./constants";
import type { WorkOrderTypeCode } from "./list";

export const MOBILE_TASK_VIEWS = [
  {
    key: "all",
    href: "/m/tasks",
    label: "我的任务",
    description: "查看本人当前任务和历史只读工单",
  },
  {
    key: "accept",
    href: "/m/tasks/accept",
    label: "待接单",
    description: "查看当前负责人为本人且等待接单的工单",
  },
  {
    key: "visit",
    href: "/m/tasks/visit",
    label: "待上门",
    description: "查看已接单并等待到场的本人工单",
  },
  {
    key: "service",
    href: "/m/tasks/service",
    label: "服务中",
    description: "查看正在服务的本人工单并登记服务记录",
  },
  {
    key: "rejected",
    href: "/m/tasks/rejected",
    label: "验收驳回",
    description: "查看验收驳回后需要补充处理的工单",
  },
] as const;

export type MobileTaskViewKey = (typeof MOBILE_TASK_VIEWS)[number]["key"];
export type MobileTaskBucket = Exclude<MobileTaskViewKey, "all">;

export const CURRENT_TASK_STATUSES: readonly WorkOrderStatus[] = [
  "PENDING_ACCEPT",
  "PENDING_VISIT",
  "IN_SERVICE",
  "PENDING_REVIEW",
];

export function isMobileTaskViewKey(value: string): value is MobileTaskViewKey {
  return MOBILE_TASK_VIEWS.some((view) => view.key === value);
}

export function parseMobileTaskBucket(value: string): MobileTaskBucket | null {
  if (value === "accept" || value === "visit" || value === "service" || value === "rejected") {
    return value;
  }
  return null;
}

export function getMobileTaskView(value: MobileTaskViewKey) {
  return MOBILE_TASK_VIEWS.find((view) => view.key === value)!;
}

export function isActiveCurrentTask(input: {
  status: WorkOrderStatus;
  access: "CURRENT_ASSIGNEE" | "FORMER_ASSIGNEE";
}) {
  return input.access === "CURRENT_ASSIGNEE" && CURRENT_TASK_STATUSES.includes(input.status);
}

export function isRejectedMobileTask(input: {
  status: WorkOrderStatus;
  reviewNote: string | null;
}) {
  return input.status === "IN_SERVICE" && Boolean(input.reviewNote?.trim());
}

export type MobileTaskAccess = "CURRENT_ASSIGNEE" | "FORMER_ASSIGNEE";

export type MobileTaskItem = {
  id: string;
  orderNo: string;
  orderType: WorkOrderTypeCode;
  status: WorkOrderStatus;
  priority: WorkOrderPriorityCode;
  serialNoSnapshot: string;
  productSeries: string | null;
  productModel: string | null;
  storeNameInput: string;
  serviceAddress: string;
  contactName: string;
  contactPhone: string;
  faultDescription: string;
  expectedVisitAt: string | null;
  acceptedAt: string | null;
  arrivedAt: string | null;
  completedAt: string | null;
  cancelReason: string | null;
  assigneeName: string | null;
  access: MobileTaskAccess;
  isReadOnly: boolean;
  isRejected: boolean;
  rejectReason: string | null;
  updatedAt: string;
  createdAt: string;
};

export type MobileTaskCounts = {
  active: number;
  history: number;
  accept: number;
  visit: number;
  service: number;
  rejected: number;
  pendingReview: number;
};

export type MobileTaskBoard = {
  view: MobileTaskViewKey;
  counts: MobileTaskCounts;
  currentTasks: MobileTaskItem[];
  historyTasks: MobileTaskItem[];
};

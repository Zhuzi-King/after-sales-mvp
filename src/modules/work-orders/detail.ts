import type {
  HandlingMethodCode,
  ServiceTypeCode,
  WorkOrderCancelTypeCode,
  WorkOrderPriorityCode,
  WorkOrderSourceCode,
  WorkOrderStatus,
} from "./constants";
import type { ServiceResultCode } from "./service-record";

export type WorkOrderDetailTypeCode = "REPAIR" | "INSPECTION" | "INSTALLATION";

export type WorkOrderDetailPerson = {
  id: string;
  name: string;
  username: string;
  role: "ADMIN" | "CUSTOMER_SERVICE" | "TECHNICIAN" | "WAREHOUSE";
  workerType: "INTERNAL" | "OUTSOURCED" | null;
  status: "ACTIVE" | "DISABLED";
};

export type WorkOrderDetailCustomer = {
  id: string;
  customerCode: string;
  name: string;
  status: "ACTIVE" | "DISABLED";
};

export type WorkOrderDetailStore = {
  id: string;
  storeCode: string;
  name: string;
  address: string;
  status: "ACTIVE" | "DISABLED";
};

export type WorkOrderDetailDevice = {
  id: string;
  deviceCode: string;
  serialNo: string;
  brand: string | null;
  productSeries: string;
  model: string | null;
  status: "ACTIVE" | "RETIRED";
};

export type WorkOrderDetailAttachment = {
  id: string;
  category: "REPORT" | "SERVICE" | "PART_IMAGE" | "OTHER";
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string | null;
  uploader: WorkOrderDetailPerson | null;
  createdAt: string;
};

export type WorkOrderDetailServiceRecord = {
  id: string;
  technicianId: string;
  technician: WorkOrderDetailPerson | null;
  result: ServiceResultCode;
  actualFault: string | null;
  solution: string | null;
  notes: string | null;
  startedAt: string;
  submittedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type WorkOrderDetailEvent = {
  id: string;
  action: string;
  fromStatus: WorkOrderStatus | null;
  toStatus: WorkOrderStatus | null;
  fromAssigneeId: string | null;
  fromAssignee: WorkOrderDetailPerson | null;
  toAssigneeId: string | null;
  toAssignee: WorkOrderDetailPerson | null;
  actorId: string | null;
  actorNameSnapshot: string;
  actor: WorkOrderDetailPerson | null;
  reason: string | null;
  createdAt: string;
};

export type WorkOrderDetail = {
  id: string;
  orderNo: string;
  orderType: WorkOrderDetailTypeCode;
  source: WorkOrderSourceCode;
  status: WorkOrderStatus;
  priority: WorkOrderPriorityCode;
  version: number;
  creatorType: "CUSTOMER" | "USER";
  createdBy: string | null;
  creatorNameSnapshot: string;
  creator: WorkOrderDetailPerson | null;
  customerId: string | null;
  customer: WorkOrderDetailCustomer | null;
  storeId: string | null;
  store: WorkOrderDetailStore | null;
  deviceId: string | null;
  device: WorkOrderDetailDevice | null;
  storeNameInput: string;
  serialNoSnapshot: string;
  productSeries: string | null;
  productModel: string | null;
  contactName: string;
  contactPhone: string;
  serviceAddress: string;
  faultDescription: string;
  expectedVisitAt: string | null;
  serviceType: ServiceTypeCode | null;
  handlingMethod: HandlingMethodCode | null;
  feeAmount: string | null;
  assigneeId: string | null;
  assignee: WorkOrderDetailPerson | null;
  dispatchedBy: string | null;
  dispatcher: WorkOrderDetailPerson | null;
  dispatchedAt: string | null;
  confirmedBy: string | null;
  confirmer: WorkOrderDetailPerson | null;
  confirmedAt: string | null;
  acceptedAt: string | null;
  arrivedAt: string | null;
  submittedReviewAt: string | null;
  reviewedBy: string | null;
  reviewer: WorkOrderDetailPerson | null;
  reviewedAt: string | null;
  reviewNote: string | null;
  completedAt: string | null;
  cancelType: WorkOrderCancelTypeCode | null;
  cancelReason: string | null;
  previousOrderId: string | null;
  previousOrder: { id: string; orderNo: string } | null;
  serviceRecord: WorkOrderDetailServiceRecord | null;
  attachments: WorkOrderDetailAttachment[];
  events: WorkOrderDetailEvent[];
  createdAt: string;
  updatedAt: string;
};

export const WORK_ORDER_EVENT_ACTION_LABELS: Record<string, string> = {
  CUSTOMER_SUBMIT: "客户提交报修",
  SERVICE_UPDATE_INFO: "客服更新资料",
  SERVICE_CONFIRM: "客服确认进入待分派",
  SERVICE_CANCEL: "客服作废工单",
  SERVICE_CREATE_MANUAL: "客服手工建单",
  TECHNICIAN_CREATE_SELF_ASSIGNED: "维修员自助建单（自动指派本人）",
  SERVICE_DISPATCH: "客服分派工单",
  SERVICE_REASSIGN: "客服改派工单",
  TECHNICIAN_ACCEPT: "维修员接单",
  TECHNICIAN_START_SERVICE: "维修员到场并开始服务",
  TECHNICIAN_SUBMIT_REVIEW: "维修员提交验收",
  SERVICE_REVIEW_APPROVE: "客服验收通过并完成工单",
  SERVICE_REVIEW_REJECT: "客服验收驳回并退回服务中",
};

export function workOrderEventActionLabel(action: string) {
  return WORK_ORDER_EVENT_ACTION_LABELS[action] ?? action;
}

export const ATTACHMENT_CATEGORY_LABELS: Record<WorkOrderDetailAttachment["category"], string> = {
  REPORT: "报修照片",
  SERVICE: "服务照片",
  PART_IMAGE: "配件图片",
  OTHER: "其他附件",
};

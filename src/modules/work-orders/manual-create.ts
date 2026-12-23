import type { WorkOrderPriorityCode, WorkOrderSourceCode, WorkOrderStatus } from "./constants";

export type ManualWorkOrderTypeCode = "REPAIR" | "INSPECTION" | "INSTALLATION";

export const WORK_ORDER_TYPE_LABELS: Record<ManualWorkOrderTypeCode, string> = {
  REPAIR: "维修工单",
  INSPECTION: "巡检工单",
  INSTALLATION: "安装工单",
};

export const WORK_ORDER_TASK_LABELS: Record<ManualWorkOrderTypeCode, string> = {
  REPAIR: "故障描述",
  INSPECTION: "巡检说明",
  INSTALLATION: "安装说明",
};

export type ManualWorkOrderSummary = {
  id: string;
  orderNo: string;
  orderType: ManualWorkOrderTypeCode;
  source: WorkOrderSourceCode;
  status: WorkOrderStatus;
  priority: WorkOrderPriorityCode;
  creatorNameSnapshot: string;
  customerId: string | null;
  storeId: string | null;
  deviceId: string | null;
  storeNameInput: string;
  serviceAddress: string;
  serialNoSnapshot: string;
  productSeries: string | null;
  productModel: string | null;
  contactName: string;
  contactPhone: string;
  faultDescription: string;
  expectedVisitAt: string | null;
  serviceType: "IN_WARRANTY" | "OUT_OF_WARRANTY" | null;
  handlingMethod: "ONSITE" | "REMOTE" | "OTHER" | null;
  feeAmount: string | null;
  version: number;
  createdAt: string;
};

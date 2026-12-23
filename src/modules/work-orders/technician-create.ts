import type {
  HandlingMethodCode,
  ServiceTypeCode,
  WorkOrderPriorityCode,
  WorkOrderSourceCode,
  WorkOrderStatus,
} from "./constants";
import type { WorkOrderDuplicateHint } from "./duplicate-hints";
import type { ManualWorkOrderTypeCode } from "./manual-create";

export type TechnicianWorkOrderSummary = {
  id: string;
  orderNo: string;
  orderType: ManualWorkOrderTypeCode;
  source: WorkOrderSourceCode;
  status: WorkOrderStatus;
  priority: WorkOrderPriorityCode;
  creatorType: "USER";
  creatorNameSnapshot: string;
  assigneeId: string;
  dispatchedBy: string;
  dispatchedAt: string;
  customerId: string;
  storeId: string;
  deviceId: string;
  storeNameInput: string;
  serviceAddress: string;
  serialNoSnapshot: string;
  productSeries: string;
  productModel: string | null;
  contactName: string;
  contactPhone: string;
  faultDescription: string;
  expectedVisitAt: string | null;
  serviceType: ServiceTypeCode | null;
  handlingMethod: HandlingMethodCode | null;
  feeAmount: string | null;
  version: number;
  createdAt: string;
  duplicateHint: WorkOrderDuplicateHint;
};

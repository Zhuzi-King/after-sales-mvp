import type {
  HandlingMethodCode,
  ServiceTypeCode,
  WorkOrderCancelTypeCode,
  WorkOrderPriorityCode,
  WorkOrderSourceCode,
  WorkOrderStatus,
} from "./constants";

export type PendingRepairSnStatus = "UNMATCHED" | "MATCHED_ACTIVE" | "MATCHED_RETIRED";
export type PendingRepairMatchReason = "SAME_SERIAL_NO" | "SAME_DEVICE";

export type PendingRepairRelatedOrder = {
  workOrderId: string;
  orderNo: string;
  status: WorkOrderStatus;
  source: WorkOrderSourceCode;
  createdAt: string;
  matchReasons: PendingRepairMatchReason[];
};

export type PendingRepairDuplicateHint = {
  suspected: boolean;
  sameSerialNo: boolean;
  sameDevice: boolean;
  relatedOrders: PendingRepairRelatedOrder[];
};

export type PendingRepairDeviceSummary = {
  id: string;
  deviceCode: string;
  serialNo: string;
  brand: string | null;
  productSeries: string;
  model: string | null;
  status: "ACTIVE" | "RETIRED";
  store: {
    id: string;
    storeCode: string;
    name: string;
    address: string;
    status: "ACTIVE" | "DISABLED";
    customer: {
      id: string;
      customerCode: string;
      name: string;
      status: "ACTIVE" | "DISABLED";
    };
  };
};

export type PendingRepairSnapshotChecks = {
  storeNameMatches: boolean;
  serviceAddressMatches: boolean;
  productSeriesMatches: boolean;
  productModelMatches: boolean;
};

export type PendingRepairOrder = {
  id: string;
  orderNo: string;
  orderType: "REPAIR" | "INSPECTION" | "INSTALLATION";
  source: WorkOrderSourceCode;
  status: WorkOrderStatus;
  priority: WorkOrderPriorityCode;
  creatorType: "CUSTOMER" | "USER";
  creatorNameSnapshot: string;
  createdAt: string;
  updatedAt: string;
  version: number;
  contactName: string;
  contactPhone: string;
  storeNameInput: string;
  serviceAddress: string;
  serialNoSnapshot: string;
  normalizedSerialNo: string;
  productSeries: string | null;
  productModel: string | null;
  faultDescription: string;
  expectedVisitAt: string | null;
  serviceType: ServiceTypeCode | null;
  handlingMethod: HandlingMethodCode | null;
  feeAmount: string | null;
  confirmedAt: string | null;
  cancelType: WorkOrderCancelTypeCode | null;
  cancelReason: string | null;
  customerId: string | null;
  storeId: string | null;
  deviceId: string | null;
  snStatus: PendingRepairSnStatus;
  device: PendingRepairDeviceSummary | null;
  snapshotChecks: PendingRepairSnapshotChecks | null;
  photoCount: number;
  duplicateHint: PendingRepairDuplicateHint;
};

export type PendingRepairListResult = {
  workOrders: PendingRepairOrder[];
  total: number;
  page: number;
  pageSize: number;
};

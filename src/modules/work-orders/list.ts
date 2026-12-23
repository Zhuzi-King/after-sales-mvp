import { z } from "zod";
import {
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_STATUSES,
  type HandlingMethodCode,
  type ServiceTypeCode,
  type WorkOrderPriorityCode,
  type WorkOrderSourceCode,
  type WorkOrderStatus,
} from "./constants";

export type WorkOrderTypeCode = "REPAIR" | "INSPECTION" | "INSTALLATION";

function isValidDateOnly(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const optionalTrimmed = (max: number, message: string) => z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string().max(max, message).optional(),
);

const optionalUuid = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.uuid().optional(),
);

const optionalDateOnly = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "日期格式必须为 YYYY-MM-DD")
    .refine(isValidDateOnly, "日期必须为有效日期")
    .optional(),
);

export const listWorkOrdersQuerySchema = z.object({
  orderType: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() || undefined : value),
    z.enum(["REPAIR", "INSPECTION", "INSTALLATION"]).optional(),
  ),
  status: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() || undefined : value),
    z.enum(WORK_ORDER_STATUSES).optional(),
  ),
  source: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() || undefined : value),
    z.enum(["CUSTOMER_QR", "SERVICE_MANUAL", "TECHNICIAN_MANUAL"]).optional(),
  ),
  assigneeId: optionalUuid,
  priority: z.preprocess(
    (value) => (typeof value === "string" ? value.trim() || undefined : value),
    z.enum(WORK_ORDER_PRIORITIES).optional(),
  ),
  storeId: optionalUuid,
  serialNo: optionalTrimmed(100, "SN 查询不能超过 100 个字符").transform((value) => value?.toUpperCase()),
  orderNo: optionalTrimmed(100, "工单编号查询不能超过 100 个字符").transform((value) => value?.toUpperCase()),
  dateFrom: optionalDateOnly,
  dateTo: optionalDateOnly,
  page: z.coerce.number().int().min(1, "页码必须大于 0").default(1),
  pageSize: z.coerce.number().int().min(1, "每页数量必须大于 0").max(100, "每页数量不能超过 100").default(20),
}).superRefine((value, context) => {
  if (value.dateFrom && value.dateTo && value.dateTo < value.dateFrom) {
    context.addIssue({
      code: "custom",
      path: ["dateTo"],
      message: "结束日期不能早于开始日期",
    });
  }
});

export type ListWorkOrdersQuery = z.infer<typeof listWorkOrdersQuerySchema>;

export type WorkOrderListCustomer = {
  id: string;
  customerCode: string;
  name: string;
};

export type WorkOrderListStore = {
  id: string;
  storeCode: string;
  name: string;
};

export type WorkOrderListDevice = {
  id: string;
  deviceCode: string;
  serialNo: string;
};

export type WorkOrderListAssignee = {
  id: string;
  name: string;
  username: string;
  workerType: "INTERNAL" | "OUTSOURCED" | null;
  status: "ACTIVE" | "DISABLED";
};

export type WorkOrderListItem = {
  id: string;
  orderNo: string;
  orderType: WorkOrderTypeCode;
  source: WorkOrderSourceCode;
  status: WorkOrderStatus;
  priority: WorkOrderPriorityCode;
  serialNoSnapshot: string;
  productSeries: string | null;
  productModel: string | null;
  storeNameInput: string;
  customer: WorkOrderListCustomer | null;
  store: WorkOrderListStore | null;
  device: WorkOrderListDevice | null;
  assignee: WorkOrderListAssignee | null;
  creatorType: "CUSTOMER" | "USER";
  creatorNameSnapshot: string;
  serviceType: ServiceTypeCode | null;
  handlingMethod: HandlingMethodCode | null;
  feeAmount: string | null;
  expectedVisitAt: string | null;
  createdAt: string;
  updatedAt: string;
  version: number;
};

export type WorkOrderListResult = {
  workOrders: WorkOrderListItem[];
  total: number;
  page: number;
  pageSize: number;
};

export type WorkOrderListFilterOptions = {
  stores: Array<{
    id: string;
    storeCode: string;
    name: string;
    status: "ACTIVE" | "DISABLED";
    customer: WorkOrderListCustomer;
  }>;
  assignees: WorkOrderListAssignee[];
};

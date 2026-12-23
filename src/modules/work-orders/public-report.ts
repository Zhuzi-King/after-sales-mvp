import { z } from "zod";

export const PUBLIC_REPORT_ORDER_TYPE = "REPAIR" as const;
export const PUBLIC_REPORT_SOURCE = "CUSTOMER_QR" as const;
export const PUBLIC_REPORT_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export const PUBLIC_REPORT_TIMEZONE_OFFSET = "+08:00" as const;
export const PUBLIC_REPORT_MAX_PHOTO_TOKENS = 20;

export const PUBLIC_REPORT_FORM_FIELDS = [
  "contactName",
  "contactPhone",
  "storeName",
  "serviceAddress",
  "serialNo",
  "productSeries",
  "faultDescription",
  "expectedVisitAt",
] as const;

export const PUBLIC_REPORT_REQUIRED_FIELDS = [
  "contactName",
  "contactPhone",
  "storeName",
  "serviceAddress",
  "serialNo",
  "faultDescription",
] as const;

export type PublicReportRequiredField = (typeof PUBLIC_REPORT_REQUIRED_FIELDS)[number];
export type PublicReportFormField = (typeof PUBLIC_REPORT_FORM_FIELDS)[number];

function isValidLocalDateTime(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = match[6] ? Number(match[6]) : 0;
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return date.getUTCFullYear() === year
    && date.getUTCMonth() === month - 1
    && date.getUTCDate() === day
    && date.getUTCHours() === hour
    && date.getUTCMinutes() === minute
    && date.getUTCSeconds() === second;
}

const optionalText = (max: number, label: string) => z.string()
  .trim()
  .max(max, `${label}不能超过 ${max} 个字符`)
  .nullable()
  .optional()
  .transform((value) => (value ? value : null));

const expectedVisitAtSchema = z.string()
  .trim()
  .nullable()
  .optional()
  .refine((value) => !value || isValidLocalDateTime(value), "期望上门时间格式无效")
  .transform((value) => (value ? value : null));

const publicReportFieldShape = {
  orderType: z.never({ error: "工单类型由系统固定为维修，客户端不能指定工单类型" }).optional(),
  contactName: z.string()
    .trim()
    .min(1, "联系人不能为空")
    .max(50, "联系人不能超过 50 个字符"),
  contactPhone: z.string()
    .trim()
    .min(1, "联系电话不能为空")
    .max(32, "联系电话不能超过 32 个字符"),
  storeName: z.string()
    .trim()
    .min(1, "门店名称不能为空")
    .max(100, "门店名称不能超过 100 个字符"),
  serviceAddress: z.string()
    .trim()
    .min(1, "服务地址不能为空")
    .max(200, "服务地址不能超过 200 个字符"),
  serialNo: z.string()
    .trim()
    .min(1, "设备 SN 不能为空")
    .max(100, "设备 SN 不能超过 100 个字符")
    .regex(/^[\x21-\x7e]+$/, "设备 SN 只能包含非空白的可见字符"),
  productSeries: optionalText(100, "产品系列"),
  faultDescription: z.string()
    .trim()
    .min(1, "故障描述不能为空")
    .max(2000, "故障描述不能超过 2000 个字符"),
  expectedVisitAt: expectedVisitAtSchema,
};

export const publicReportInputSchema = z.object(publicReportFieldShape).strict();

const idempotencyKeySchema = z.string()
  .trim()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "报修提交标识格式无效")
  .transform((value) => value.toLowerCase());

const uploadTokenSchema = z.string()
  .regex(/^[A-Za-z0-9_-]{43}$/, "照片上传凭据格式无效");

export const publicReportSubmissionSchema = z.object({
  ...publicReportFieldShape,
  idempotencyKey: idempotencyKeySchema,
  uploadTokens: z.array(uploadTokenSchema)
    .max(PUBLIC_REPORT_MAX_PHOTO_TOKENS, `一次最多提交 ${PUBLIC_REPORT_MAX_PHOTO_TOKENS} 张照片`)
    .default([])
    .refine((tokens) => new Set(tokens).size === tokens.length, "照片上传凭据不能重复"),
}).strict();

type PublicReportFields = z.infer<typeof publicReportInputSchema>;

export type PublicReportSubmission = Omit<PublicReportFields, "orderType"> & {
  orderType: typeof PUBLIC_REPORT_ORDER_TYPE;
  source: typeof PUBLIC_REPORT_SOURCE;
};

export type PublicReportOrderSubmission = Omit<PublicReportSubmission, "orderType" | "source"> & {
  orderType: typeof PUBLIC_REPORT_ORDER_TYPE;
  source: typeof PUBLIC_REPORT_SOURCE;
  idempotencyKey: string;
  uploadTokens: string[];
};

export function parsePublicReportInput(input: unknown): PublicReportSubmission {
  const data = publicReportInputSchema.parse(input);
  return {
    orderType: PUBLIC_REPORT_ORDER_TYPE,
    source: PUBLIC_REPORT_SOURCE,
    contactName: data.contactName,
    contactPhone: data.contactPhone,
    storeName: data.storeName,
    serviceAddress: data.serviceAddress,
    serialNo: data.serialNo,
    productSeries: data.productSeries,
    faultDescription: data.faultDescription,
    expectedVisitAt: data.expectedVisitAt,
  };
}

export function parsePublicReportSubmission(input: unknown): PublicReportOrderSubmission {
  const data = publicReportSubmissionSchema.parse(input);
  return {
    orderType: PUBLIC_REPORT_ORDER_TYPE,
    source: PUBLIC_REPORT_SOURCE,
    idempotencyKey: data.idempotencyKey,
    uploadTokens: data.uploadTokens,
    contactName: data.contactName,
    contactPhone: data.contactPhone,
    storeName: data.storeName,
    serviceAddress: data.serviceAddress,
    serialNo: data.serialNo,
    productSeries: data.productSeries,
    faultDescription: data.faultDescription,
    expectedVisitAt: data.expectedVisitAt,
  };
}

export function normalizeSerialNoForMatch(serialNo: string) {
  return serialNo.trim().toUpperCase();
}

export function toExpectedVisitAtDate(value: string | null) {
  if (!value) return null;
  const withSeconds = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ? `${value}:00` : value;
  return new Date(`${withSeconds}${PUBLIC_REPORT_TIMEZONE_OFFSET}`);
}

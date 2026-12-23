import { z } from "zod";

export const deviceStatusSchema = z.enum(["ACTIVE", "RETIRED"]);
export const entityIdSchema = z.uuid();

function isValidDateOnly(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const dateOnlySchema = z.string().trim().refine(isValidDateOnly, "日期格式必须为 YYYY-MM-DD 且为有效日期");

const optionalDateSchema = z.union([z.literal(""), dateOnlySchema])
  .nullable()
  .optional()
  .transform((value) => (value === undefined ? undefined : (value || null)));

const deviceCodeSchema = z.string()
  .trim()
  .min(1, "设备编号不能为空")
  .max(32, "设备编号不能超过 32 个字符")
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "设备编号仅支持字母、数字、点、下划线和短横线")
  .transform((value) => value.toUpperCase());

const serialNoSchema = z.string()
  .trim()
  .min(1, "设备 SN 不能为空")
  .max(100, "设备 SN 不能超过 100 个字符")
  .regex(/^[\x21-\x7e]+$/, "设备 SN 只能包含非空白的可见字符")
  .transform((value) => value.toUpperCase());

const productSeriesSchema = z.string().trim().min(1, "产品系列不能为空").max(100, "产品系列不能超过 100 个字符");

const optionalText = (max: number, label: string) => z.string()
  .trim()
  .max(max, `${label}不能超过 ${max} 个字符`)
  .nullable()
  .optional()
  .transform((value) => (value === undefined ? undefined : (value || null)));

function validateWarrantyRange(
  value: { warrantyStart?: string | null; warrantyEnd?: string | null },
  context: z.RefinementCtx,
) {
  if (value.warrantyStart && value.warrantyEnd && value.warrantyEnd < value.warrantyStart) {
    context.addIssue({
      code: "custom",
      path: ["warrantyEnd"],
      message: "保修结束日期不能早于保修开始日期",
    });
  }
}

export const createDeviceSchema = z.object({
  storeId: entityIdSchema,
  deviceCode: deviceCodeSchema,
  serialNo: serialNoSchema,
  brand: optionalText(100, "品牌"),
  productSeries: productSeriesSchema,
  model: optionalText(100, "型号"),
  installedAt: optionalDateSchema,
  warrantyStart: optionalDateSchema,
  warrantyEnd: optionalDateSchema,
}).superRefine(validateWarrantyRange);

export const updateDeviceSchema = z.object({
  storeId: entityIdSchema.optional(),
  deviceCode: deviceCodeSchema.optional(),
  serialNo: serialNoSchema.optional(),
  brand: optionalText(100, "品牌"),
  productSeries: productSeriesSchema.optional(),
  model: optionalText(100, "型号"),
  installedAt: optionalDateSchema,
  warrantyStart: optionalDateSchema,
  warrantyEnd: optionalDateSchema,
  status: deviceStatusSchema.optional(),
})
  .refine((value) => Object.values(value).some((item) => item !== undefined), "至少提供一个修改字段")
  .superRefine(validateWarrantyRange);

export const listDevicesQuerySchema = z.object({
  query: z.string().trim().max(100).optional(),
  customerId: entityIdSchema.optional(),
  storeId: entityIdSchema.optional(),
  status: deviceStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

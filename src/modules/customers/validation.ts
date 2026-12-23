import { z } from "zod";

export const archiveStatusSchema = z.enum(["ACTIVE", "DISABLED"]);
export const entityIdSchema = z.uuid();

const archiveCodeSchema = z.string()
  .trim()
  .min(1, "编号不能为空")
  .max(32, "编号不能超过 32 个字符")
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "编号仅支持字母、数字、点、下划线和短横线")
  .transform((value) => value.toUpperCase());

const archiveNameSchema = z.string().trim().min(1, "名称不能为空").max(100, "名称不能超过 100 个字符");

const requiredAddressSchema = z.string().trim().min(1, "地址不能为空").max(200, "地址不能超过 200 个字符");

const optionalText = (max: number) => z.string()
  .trim()
  .max(max)
  .nullable()
  .optional()
  .transform((value) => (value === undefined ? undefined : (value || null)));

const customerCodeField = archiveCodeSchema;
const storeCodeField = archiveCodeSchema;

export const createCustomerSchema = z.object({
  customerCode: customerCodeField,
  name: archiveNameSchema,
  contactName: optionalText(50),
  contactPhone: optionalText(32),
  notes: optionalText(500),
});

export const updateCustomerSchema = z.object({
  customerCode: customerCodeField.optional(),
  name: archiveNameSchema.optional(),
  contactName: optionalText(50),
  contactPhone: optionalText(32),
  status: archiveStatusSchema.optional(),
  notes: optionalText(500),
}).refine((value) => Object.values(value).some((item) => item !== undefined), "至少提供一个修改字段");

export const createStoreSchema = z.object({
  customerId: entityIdSchema,
  storeCode: storeCodeField,
  name: archiveNameSchema,
  address: requiredAddressSchema,
  contactName: optionalText(50),
  contactPhone: optionalText(32),
});

export const updateStoreSchema = z.object({
  customerId: entityIdSchema.optional(),
  storeCode: storeCodeField.optional(),
  name: archiveNameSchema.optional(),
  address: requiredAddressSchema.optional(),
  contactName: optionalText(50),
  contactPhone: optionalText(32),
  status: archiveStatusSchema.optional(),
}).refine((value) => Object.values(value).some((item) => item !== undefined), "至少提供一个修改字段");

export const listCustomersQuerySchema = z.object({
  query: z.string().trim().max(100).optional(),
  status: archiveStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const listStoresQuerySchema = z.object({
  query: z.string().trim().max(100).optional(),
  customerId: entityIdSchema.optional(),
  status: archiveStatusSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const listCustomerOptionsQuerySchema = z.object({
  query: z.string().trim().max(100).optional(),
  includeDisabled: z.union([z.boolean(), z.enum(["true", "false"])])
    .optional()
    .transform((value) => value === true || value === "true"),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

export const listStoreOptionsQuerySchema = z.object({
  customerId: entityIdSchema,
  query: z.string().trim().max(100).optional(),
  includeDisabled: z.union([z.boolean(), z.enum(["true", "false"])]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
});

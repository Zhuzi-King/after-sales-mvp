import { z } from "zod";
import { ApiError } from "../../lib/api";

export const userRoleSchema = z.enum(["ADMIN", "CUSTOMER_SERVICE", "TECHNICIAN", "WAREHOUSE"]);
export const workerTypeSchema = z.enum(["INTERNAL", "OUTSOURCED"]);
export const passwordSchema = z.string().min(8).max(128);

const nameSchema = z.string().trim().min(1).max(50);
const phoneSchema = z.string().trim().max(32).transform((value) => value || null);
const usernameSchema = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,32}$/);

export const createUserSchema = z.object({
  username: usernameSchema,
  password: passwordSchema,
  name: nameSchema,
  phone: phoneSchema.optional().nullable(),
  role: userRoleSchema,
  workerType: workerTypeSchema.nullable().optional(),
});

export const updateUserSchema = z.object({
  name: nameSchema.optional(),
  phone: phoneSchema.optional().nullable(),
  role: userRoleSchema.optional(),
  workerType: workerTypeSchema.nullable().optional(),
}).refine((value) => Object.values(value).some((item) => item !== undefined), "至少提供一个修改字段");

export const resetPasswordSchema = z.object({ password: passwordSchema });

export const changePasswordSchema = z.object({
  currentPassword: passwordSchema,
  newPassword: passwordSchema,
}).refine((value) => value.currentPassword !== value.newPassword, {
  message: "新密码不能与当前密码相同",
  path: ["newPassword"],
});

export const listUsersQuerySchema = z.object({
  query: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export function normalizeWorkerType(role: z.infer<typeof userRoleSchema>, workerType: z.infer<typeof workerTypeSchema> | null | undefined) {
  if (role === "TECHNICIAN") {
    if (!workerType) throw new ApiError(400, "INVALID_INPUT", "维修人员必须选择内部或外包属性");
    return workerType;
  }
  return null;
}

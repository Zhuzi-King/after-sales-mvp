import { z } from "zod";

export type NotificationItem = {
  id: string;
  title: string;
  content: string;
  workOrderId: string | null;
  workOrderNo: string | null;
  partRequestId: string | null;
  readAt: string | null;
  createdAt: string;
};

export type NotificationListResult = {
  notifications: NotificationItem[];
  total: number;
  unreadCount: number;
  page: number;
  pageSize: number;
};

const unreadOnlySchema = z.preprocess(
  (value) => (typeof value === "string" ? value.trim() || undefined : value),
  z.union([z.boolean(), z.enum(["true", "false"])]).optional(),
).transform((value) => value === true || value === "true");

export const notificationListQuerySchema = z.object({
  unreadOnly: unreadOnlySchema,
  page: z.coerce.number().int().min(1, "页码必须大于 0").default(1),
  pageSize: z.coerce.number().int().min(1, "每页数量必须大于 0").max(100, "每页数量不能超过 100").default(20),
});

export type NotificationListQuery = z.infer<typeof notificationListQuerySchema>;

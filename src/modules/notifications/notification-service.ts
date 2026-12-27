import { z } from "zod";
import type { Prisma, UserRole } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import type { PolicyUser } from "../auth/permissions";
import {
  notificationListQuerySchema,
  type NotificationItem,
  type NotificationListResult,
} from "./notifications";

type NotificationRow = Prisma.NotificationGetPayload<{
  include: { workOrder: { select: { orderNo: true } } };
}>;

function toNotificationItem(row: NotificationRow): NotificationItem {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    workOrderId: row.workOrderId,
    workOrderNo: row.workOrder?.orderNo ?? null,
    partRequestId: row.partRequestId,
    readAt: row.readAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

export type NotificationEntry = {
  userId: string;
  title: string;
  content: string;
  workOrderId?: string | null;
  partRequestId?: string | null;
  createdAt: Date;
};

export async function createNotifications(
  tx: Prisma.TransactionClient,
  entries: NotificationEntry[],
) {
  if (entries.length === 0) return;
  await tx.notification.createMany({
    data: entries.map((entry) => ({
      userId: entry.userId,
      title: entry.title,
      content: entry.content,
      workOrderId: entry.workOrderId ?? null,
      partRequestId: entry.partRequestId ?? null,
      createdAt: entry.createdAt,
    })),
  });
}

export async function notifyActiveRoleUsers(
  tx: Prisma.TransactionClient,
  roles: readonly UserRole[],
  payload: {
    workOrderId?: string | null;
    partRequestId?: string | null;
    title: string;
    content: string;
    createdAt: Date;
  },
) {
  const users = await tx.user.findMany({
    where: { role: { in: [...roles] }, status: "ACTIVE" },
    select: { id: true },
  });
  await createNotifications(
    tx,
    users.map((user) => ({
      userId: user.id,
      title: payload.title,
      content: payload.content,
      workOrderId: payload.workOrderId ?? null,
      partRequestId: payload.partRequestId ?? null,
      createdAt: payload.createdAt,
    })),
  );
}

export async function getUnreadNotificationCount(userId: string): Promise<number> {
  return getPrismaClient().notification.count({ where: { userId, readAt: null } });
}

export async function listNotifications(
  user: PolicyUser,
  input: unknown = {},
): Promise<NotificationListResult> {
  const query = notificationListQuerySchema.parse(input);
  const prisma = getPrismaClient();
  const where: Prisma.NotificationWhereInput = {
    userId: user.id,
    ...(query.unreadOnly ? { readAt: null } : {}),
  };
  const [total, rows, unreadCount] = await Promise.all([
    prisma.notification.count({ where }),
    prisma.notification.findMany({
      where,
      include: { workOrder: { select: { orderNo: true } } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.notification.count({ where: { userId: user.id, readAt: null } }),
  ]);
  return {
    notifications: rows.map(toNotificationItem),
    total,
    unreadCount,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function markNotificationRead(
  user: PolicyUser,
  notificationId: string,
  now = new Date(),
): Promise<{ notification: NotificationItem; unreadCount: number }> {
  const id = z.uuid().parse(notificationId);
  const prisma = getPrismaClient();
  const existing = await prisma.notification.findFirst({
    where: { id, userId: user.id },
    include: { workOrder: { select: { orderNo: true } } },
  });
  if (!existing) {
    throw new ApiError(404, "NOTIFICATION_NOT_FOUND", "通知不存在");
  }
  let readAt = existing.readAt;
  if (!readAt) {
    const updated = await prisma.notification.updateMany({
      where: { id, userId: user.id, readAt: null },
      data: { readAt: now },
    });
    if (updated.count === 1) {
      readAt = now;
    } else {
      const refreshed = await prisma.notification.findFirst({
        where: { id, userId: user.id },
        select: { readAt: true },
      });
      readAt = refreshed?.readAt ?? now;
    }
  }
  const unreadCount = await getUnreadNotificationCount(user.id);
  return {
    notification: toNotificationItem({ ...existing, readAt }),
    unreadCount,
  };
}

export async function markAllNotificationsRead(
  user: PolicyUser,
  now = new Date(),
): Promise<{ updated: number; unreadCount: number }> {
  const updated = await getPrismaClient().notification.updateMany({
    where: { userId: user.id, readAt: null },
    data: { readAt: now },
  });
  return { updated: updated.count, unreadCount: 0 };
}

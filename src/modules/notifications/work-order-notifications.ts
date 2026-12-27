import type { Prisma } from "../../generated/prisma/client";
import { WORK_ORDER_TYPES } from "../work-orders/constants";
import { createNotifications, notifyActiveRoleUsers } from "./notification-service";

const SERVICE_DESK_ROLES = ["ADMIN", "CUSTOMER_SERVICE"] as const;

export type WorkOrderNotificationType = "REPAIR" | "INSPECTION" | "INSTALLATION";

export function workOrderNotificationTypeLabel(orderType: WorkOrderNotificationType) {
  return WORK_ORDER_TYPES.find((item) => item.code === orderType)?.label ?? orderType;
}

export async function notifyServiceDesk(
  tx: Prisma.TransactionClient,
  payload: {
    workOrderId: string;
    title: string;
    content: string;
    createdAt: Date;
  },
) {
  await notifyActiveRoleUsers(tx, SERVICE_DESK_ROLES, payload);
}

export async function notifyAssignedUser(
  tx: Prisma.TransactionClient,
  userId: string | null | undefined,
  payload: {
    workOrderId: string;
    title: string;
    content: string;
    createdAt: Date;
  },
) {
  if (!userId) return;
  await createNotifications(tx, [{ userId, ...payload }]);
}

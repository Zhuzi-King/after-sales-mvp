import { withApiLogging } from "@/lib/api";
import { requireCurrentUser } from "@/modules/auth/current-user";
import { markAllNotificationsRead } from "@/modules/notifications/notification-service";

export const POST = withApiLogging(async () => {
  const actor = await requireCurrentUser();
  return Response.json(await markAllNotificationsRead(actor));
});

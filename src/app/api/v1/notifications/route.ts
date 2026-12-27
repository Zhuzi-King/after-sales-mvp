import { withApiLogging } from "@/lib/api";
import { requireCurrentUser } from "@/modules/auth/current-user";
import { listNotifications } from "@/modules/notifications/notification-service";

export const GET = withApiLogging(async (request) => {
  const actor = await requireCurrentUser();
  const query = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listNotifications(actor, query));
});

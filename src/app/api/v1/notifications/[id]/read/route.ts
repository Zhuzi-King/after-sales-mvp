import { withApiLogging } from "@/lib/api";
import { requireCurrentUser } from "@/modules/auth/current-user";
import { markNotificationRead } from "@/modules/notifications/notification-service";

type Context = { params: Promise<{ id: string }> };

export const POST = withApiLogging<Context>(async (_request, context) => {
  const actor = await requireCurrentUser();
  const { id } = await context.params;
  return Response.json(await markNotificationRead(actor, id));
});

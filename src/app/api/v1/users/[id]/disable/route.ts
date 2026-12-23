import { withApiLogging } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/roles";
import { setUserStatus } from "@/modules/users/service";

type Context = { params: Promise<{ id: string }> };

export const POST = withApiLogging<Context>(async (_request, context) => {
  const actor = await requireAdmin();
  const { id } = await context.params;
  return Response.json({ user: await setUserStatus(actor.id, id, "DISABLED") });
});

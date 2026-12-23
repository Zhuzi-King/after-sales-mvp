import { readJson, withApiLogging } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/roles";
import { resetUserPassword } from "@/modules/users/service";

type Context = { params: Promise<{ id: string }> };

export const POST = withApiLogging<Context>(async (request, context) => {
  const actor = await requireAdmin();
  const { id } = await context.params;
  return Response.json({ user: await resetUserPassword(actor.id, id, await readJson(request)) });
});

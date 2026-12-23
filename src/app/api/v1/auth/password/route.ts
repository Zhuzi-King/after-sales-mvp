import { readJson, withApiLogging } from "@/lib/api";
import { requireCurrentUser } from "@/modules/auth/current-user";
import { changeOwnPassword } from "@/modules/users/service";

export const POST = withApiLogging(async (request) => {
  const actor = await requireCurrentUser();
  return Response.json({ user: await changeOwnPassword(actor.id, await readJson(request)) });
});

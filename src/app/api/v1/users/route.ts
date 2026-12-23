import { readJson, withApiLogging } from "@/lib/api";
import { requireAdmin } from "@/modules/auth/roles";
import { createUser, listUsers } from "@/modules/users/service";

export const GET = withApiLogging(async (request) => {
  await requireAdmin();
  const query = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listUsers(query));
});

export const POST = withApiLogging(async (request) => {
  const actor = await requireAdmin();
  const user = await createUser(actor.id, await readJson(request));
  return Response.json({ user }, { status: 201 });
});

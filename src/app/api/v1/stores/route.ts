import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { createStore, listStores } from "@/modules/customers/service";

export const GET = withApiLogging(async (request) => {
  await requireUserPermission("customer-device:manage");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listStores(query));
});

export const POST = withApiLogging(async (request) => {
  const actor = await requireUserPermission("customer-device:manage");
  const store = await createStore(actor.id, await readJson(request));
  return Response.json({ store }, { status: 201 });
});

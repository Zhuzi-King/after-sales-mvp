import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { createCustomer, listCustomers } from "@/modules/customers/service";

export const GET = withApiLogging(async (request) => {
  await requireUserPermission("customer-device:manage");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listCustomers(query));
});

export const POST = withApiLogging(async (request) => {
  const actor = await requireUserPermission("customer-device:manage");
  const customer = await createCustomer(actor.id, await readJson(request));
  return Response.json({ customer }, { status: 201 });
});

import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { updateCustomer } from "@/modules/customers/service";

type Context = { params: Promise<{ id: string }> };

export const PATCH = withApiLogging<Context>(async (request, context) => {
  const actor = await requireUserPermission("customer-device:manage");
  const { id } = await context.params;
  return Response.json({ customer: await updateCustomer(actor.id, id, await readJson(request)) });
});

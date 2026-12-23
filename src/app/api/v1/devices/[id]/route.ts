import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { updateDevice } from "@/modules/devices/service";

type Context = { params: Promise<{ id: string }> };

export const PATCH = withApiLogging<Context>(async (request, context) => {
  const actor = await requireUserPermission("customer-device:manage");
  const { id } = await context.params;
  return Response.json({ device: await updateDevice(actor.id, id, await readJson(request)) });
});

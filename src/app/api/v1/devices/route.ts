import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { createDevice, listDevices } from "@/modules/devices/service";

export const GET = withApiLogging(async (request) => {
  await requireUserPermission("customer-device:manage");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listDevices(query));
});

export const POST = withApiLogging(async (request) => {
  const actor = await requireUserPermission("customer-device:manage");
  const device = await createDevice(actor.id, await readJson(request));
  return Response.json({ device }, { status: 201 });
});

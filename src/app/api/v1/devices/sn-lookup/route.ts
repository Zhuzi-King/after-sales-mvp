import { withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { lookupDeviceBySerialNo } from "@/modules/devices/sn-lookup";

export const GET = withApiLogging(async (request) => {
  const user = await requireUserPermission("device:lookup-by-sn");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  const device = await lookupDeviceBySerialNo(user, query);
  return Response.json({ device });
});

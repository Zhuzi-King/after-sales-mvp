import { withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { listStoreOptions } from "@/modules/customers/service";

export const GET = withApiLogging(async (request) => {
  await requireUserPermission("customer-device:manage");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listStoreOptions(query));
});

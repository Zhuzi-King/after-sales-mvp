import { withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { listPendingRepairOrders } from "@/modules/work-orders/pending-review-service";

export const GET = withApiLogging(async (request) => {
  await requireUserPermission("work-orders:review");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listPendingRepairOrders(query));
});

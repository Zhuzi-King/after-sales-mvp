import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { approveWorkOrderReview } from "@/modules/work-orders/acceptance-review-service";

type Context = { params: Promise<{ id: string }> };

export const POST = withApiLogging<Context>(async (request, context) => {
  const actor = await requireUserPermission("work-orders:review");
  const { id } = await context.params;
  const workOrder = await approveWorkOrderReview(actor, id, await readJson(request));
  return Response.json({ workOrder });
});

import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { updateRepairOrderReviewInfo } from "@/modules/work-orders/review-service";

type Context = { params: Promise<{ id: string }> };

export const PATCH = withApiLogging<Context>(async (request, context) => {
  const actor = await requireUserPermission("work-orders:review");
  const { id } = await context.params;
  const workOrder = await updateRepairOrderReviewInfo(actor, id, await readJson(request));
  return Response.json({ workOrder });
});

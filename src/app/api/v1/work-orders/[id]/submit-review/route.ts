import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { submitWorkOrderForReview } from "@/modules/work-orders/acceptance-review-service";

type Context = { params: Promise<{ id: string }> };

export const POST = withApiLogging<Context>(async (request, context) => {
  const actor = await requireUserPermission("work-orders:operate");
  const { id } = await context.params;
  const workOrder = await submitWorkOrderForReview(actor, id, await readJson(request));
  return Response.json({ workOrder });
});

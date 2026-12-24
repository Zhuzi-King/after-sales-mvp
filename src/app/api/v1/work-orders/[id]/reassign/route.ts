import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { reassignWorkOrder } from "@/modules/work-orders/dispatch-service";

type Context = { params: Promise<{ id: string }> };

export const POST = withApiLogging<Context>(async (request, context) => {
  const actor = await requireUserPermission("work-orders:dispatch");
  const { id } = await context.params;
  const workOrder = await reassignWorkOrder(actor, id, await readJson(request));
  return Response.json({ workOrder });
});

import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { startWorkOrderService } from "@/modules/work-orders/technician-operation-service";

type Context = { params: Promise<{ id: string }> };

export const POST = withApiLogging<Context>(async (request, context) => {
  const actor = await requireUserPermission("work-orders:operate");
  const { id } = await context.params;
  const workOrder = await startWorkOrderService(actor, id, await readJson(request));
  return Response.json({ workOrder });
});

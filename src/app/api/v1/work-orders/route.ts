import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { createManualWorkOrder } from "@/modules/work-orders/manual-create-service";

export const POST = withApiLogging(async (request) => {
  const actor = await requireUserPermission("work-orders:create");
  const workOrder = await createManualWorkOrder(actor, await readJson(request));
  return Response.json({ workOrder }, { status: 201 });
});

import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { createManualWorkOrder } from "@/modules/work-orders/manual-create-service";
import { createTechnicianWorkOrder } from "@/modules/work-orders/technician-create-service";

export const POST = withApiLogging(async (request) => {
  const actor = await requireUserPermission("work-orders:create");
  const payload = await readJson(request);
  const workOrder = actor.role === "TECHNICIAN"
    ? await createTechnicianWorkOrder(actor, payload)
    : await createManualWorkOrder(actor, payload);
  return Response.json({ workOrder }, { status: 201 });
});

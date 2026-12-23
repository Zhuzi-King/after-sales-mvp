import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { listWorkOrders } from "@/modules/work-orders/list-service";
import { createManualWorkOrder } from "@/modules/work-orders/manual-create-service";
import { createTechnicianWorkOrder } from "@/modules/work-orders/technician-create-service";

export const GET = withApiLogging(async (request) => {
  const actor = await requireUserPermission("work-orders:read");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await listWorkOrders(actor, query));
});

export const POST = withApiLogging(async (request) => {
  const actor = await requireUserPermission("work-orders:create");
  const payload = await readJson(request);
  const workOrder = actor.role === "TECHNICIAN"
    ? await createTechnicianWorkOrder(actor, payload)
    : await createManualWorkOrder(actor, payload);
  return Response.json({ workOrder }, { status: 201 });
});

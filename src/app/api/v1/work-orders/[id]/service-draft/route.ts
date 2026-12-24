import { readJson, withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { saveServiceRecordDraft } from "@/modules/work-orders/service-record-draft-service";

type Context = { params: Promise<{ id: string }> };

export const PUT = withApiLogging<Context>(async (request, context) => {
  const actor = await requireUserPermission("work-orders:operate");
  const { id } = await context.params;
  const result = await saveServiceRecordDraft(actor, id, await readJson(request));
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
});

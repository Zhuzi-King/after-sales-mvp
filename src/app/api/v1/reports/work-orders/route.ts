import { withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { getWorkOrderReport } from "@/modules/reports/work-order-report-service";

export const GET = withApiLogging(async (request) => {
  const actor = await requireUserPermission("reports:read");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  return Response.json(await getWorkOrderReport(actor, query));
});

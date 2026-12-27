import { withApiLogging } from "@/lib/api";
import { requireUserPermission } from "@/modules/auth/roles";
import { formatWorkOrderReportCsv } from "@/modules/reports/work-order-report";
import { getWorkOrderReport } from "@/modules/reports/work-order-report-service";

export const GET = withApiLogging(async (request) => {
  const actor = await requireUserPermission("reports:read");
  const query = Object.fromEntries(new URL(request.url).searchParams);
  const report = await getWorkOrderReport(actor, query);
  const dateStamp = report.generatedAt.slice(0, 10).replaceAll("-", "");
  const body = `\uFEFF${formatWorkOrderReportCsv(report)}`;
  return new Response(body, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="work-order-stats-${dateStamp}.csv"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
});

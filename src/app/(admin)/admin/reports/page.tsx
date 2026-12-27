import Link from "next/link";
import { requireBackendPage } from "@/modules/auth/page-guards";
import {
  workOrderReportQuerySchema,
  workOrderReportRangeLabel,
  type WorkOrderReport,
} from "@/modules/reports/work-order-report";
import { getWorkOrderReport } from "@/modules/reports/work-order-report-service";

type ReportPageProps = {
  searchParams: Promise<{ dateFrom?: string | string[]; dateTo?: string | string[] }>;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function ReportTable({
  title,
  testId,
  rows,
  emptyText,
}: {
  title: string;
  testId: string;
  rows: Array<{ key: string; label: string; count: number }>;
  emptyText: string;
}) {
  return (
    <section className="repair-section" data-testid={testId}>
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="repair-empty-hint">{emptyText}</p>
      ) : (
        <div className="table-scroll">
          <table className="user-table history-table">
            <thead>
              <tr>
                <th>分组</th>
                <th>工单数量</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key}>
                  <td>{row.label}</td>
                  <td>{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function ReportFilter({
  dateFrom,
  dateTo,
  exportHref,
}: {
  dateFrom: string;
  dateTo: string;
  exportHref?: string;
}) {
  return (
    <section className="repair-section" data-testid="report-filter">
      <h3>统计筛选</h3>
      <p className="manual-form-note">
        按工单创建时间筛选（北京时间自然日，起止日期均包含）。统计直接聚合当前业务表，不维护冗余统计表；导出 CSV 沿用相同筛选和权限。
      </p>
      <form className="report-filter-form" method="get" action="/admin/reports">
        <label>开始日期
          <input type="date" name="dateFrom" defaultValue={dateFrom} data-testid="report-date-from" />
        </label>
        <label>结束日期
          <input type="date" name="dateTo" defaultValue={dateTo} data-testid="report-date-to" />
        </label>
        <div className="report-filter-actions">
          <button type="submit" className="primary-action" data-testid="report-search">查询</button>
          <Link className="secondary-action" href="/admin/reports">重置</Link>
          {exportHref ? (
            <a className="secondary-action" href={exportHref} data-testid="report-export-link">导出 CSV</a>
          ) : null}
        </div>
      </form>
    </section>
  );
}

function ReportTables({ report }: { report: WorkOrderReport }) {
  return (
    <>
      <section className="report-summary-grid" data-testid="report-summary">
        <article className="report-summary-card">
          <span>工单总数</span>
          <strong data-testid="report-total">{report.total}</strong>
        </article>
        <article className="report-summary-card">
          <span>统计日期范围</span>
          <strong>{workOrderReportRangeLabel(report.filters)}</strong>
        </article>
        <article className="report-summary-card">
          <span>数据更新时间</span>
          <strong>{formatDateTime(report.generatedAt)}</strong>
        </article>
      </section>
      <div className="repair-grid">
        <ReportTable
          title="按状态统计"
          testId="report-status-table"
          rows={report.byStatus.map((row) => ({ key: row.status, label: row.label, count: row.count }))}
          emptyText="暂无状态统计数据"
        />
        <ReportTable
          title="按来源统计"
          testId="report-source-table"
          rows={report.bySource.map((row) => ({ key: row.source, label: row.label, count: row.count }))}
          emptyText="暂无来源统计数据"
        />
        <ReportTable
          title="按人员统计"
          testId="report-assignee-table"
          rows={report.byAssignee.map((row) => ({
            key: row.assigneeId ?? "unassigned",
            label: row.label,
            count: row.count,
          }))}
          emptyText="暂无人员统计数据"
        />
        <ReportTable
          title="按门店统计"
          testId="report-store-table"
          rows={report.byStore.map((row) => ({
            key: row.storeId ?? "unlinked",
            label: row.label,
            count: row.count,
          }))}
          emptyText="暂无门店统计数据"
        />
      </div>
    </>
  );
}

export default async function WorkOrderReportPage({ searchParams }: ReportPageProps) {
  const user = await requireBackendPage("reports:read");
  const params = await searchParams;
  const rawFrom = firstParam(params.dateFrom)?.trim() ?? "";
  const rawTo = firstParam(params.dateTo)?.trim() ?? "";
  const parsed = workOrderReportQuerySchema.safeParse({
    dateFrom: rawFrom || undefined,
    dateTo: rawTo || undefined,
  });

  if (!parsed.success) {
    return (
      <div className="content-stack" data-testid="work-order-report">
        <section className="page-heading">
          <span className="eyebrow">工单中心 · 工单统计</span>
          <h1>工单统计</h1>
          <p>状态、来源、人员和门店四个维度的基础统计与 CSV 导出。</p>
        </section>
        <ReportFilter dateFrom={rawFrom} dateTo={rawTo} />
        <p role="alert" className="form-error" data-testid="report-error">
          日期筛选无效：{parsed.error.issues[0]?.message ?? "请检查开始日期和结束日期"}
        </p>
      </div>
    );
  }

  const report = await getWorkOrderReport(user, parsed.data);
  const exportParams = new URLSearchParams();
  if (report.filters.dateFrom) exportParams.set("dateFrom", report.filters.dateFrom);
  if (report.filters.dateTo) exportParams.set("dateTo", report.filters.dateTo);
  const exportQuery = exportParams.toString();
  const exportHref = `/api/v1/reports/work-orders/export${exportQuery ? `?${exportQuery}` : ""}`;

  return (
    <div className="content-stack" data-testid="work-order-report">
      <section className="page-heading">
        <span className="eyebrow">工单中心 · 工单统计</span>
        <h1>工单统计</h1>
        <p>按状态、来源、人员和门店统计工单数量，支持按创建日期范围筛选和 CSV 导出；统计沿用当前账号的报表权限。</p>
      </section>
      <ReportFilter
        dateFrom={report.filters.dateFrom ?? ""}
        dateTo={report.filters.dateTo ?? ""}
        exportHref={exportHref}
      />
      <ReportTables report={report} />
    </div>
  );
}

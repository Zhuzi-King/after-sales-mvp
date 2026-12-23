"use client";

import { useState, type FormEvent } from "react";
import {
  WORK_ORDER_SOURCE_LABELS,
  WORK_ORDER_STATUSES,
  WORK_ORDER_STATUS_LABELS,
  type WorkOrderSourceCode,
  type WorkOrderStatus,
} from "@/modules/work-orders/constants";
import type { PendingRepairListResult, PendingRepairOrder } from "@/modules/work-orders/pending-review";

type RepairFilter = {
  status: string;
  serialNo: string;
  dateFrom: string;
  dateTo: string;
};

const DEFAULT_FILTER: RepairFilter = {
  status: "PENDING_CONFIRM",
  serialNo: "",
  dateFrom: "",
  dateTo: "",
};
const PAGE_SIZE = 20;

async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json() as { error?: { message?: string } };
  if (!response.ok) throw new Error(data.error?.message ?? "操作失败");
  return data as T;
}

function statusLabel(status: WorkOrderStatus) {
  return WORK_ORDER_STATUS_LABELS[status] ?? status;
}

function sourceLabel(source: WorkOrderSourceCode) {
  return WORK_ORDER_SOURCE_LABELS[source] ?? source;
}

function matchReasonLabel(reason: "SAME_SERIAL_NO" | "SAME_DEVICE") {
  return reason === "SAME_SERIAL_NO" ? "同 SN" : "同设备";
}

function formatDateTime(value: string | null) {
  if (!value) return "未填写";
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

function repairParams(page: number, filter: RepairFilter) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (filter.status) params.set("status", filter.status);
  if (filter.serialNo.trim()) params.set("serialNo", filter.serialNo.trim());
  if (filter.dateFrom) params.set("dateFrom", filter.dateFrom);
  if (filter.dateTo) params.set("dateTo", filter.dateTo);
  return params;
}

function snapshotMismatches(order: PendingRepairOrder) {
  if (!order.device || !order.snapshotChecks) return [];
  const mismatches: Array<{ label: string; snapshot: string; archive: string }> = [];
  if (!order.snapshotChecks.storeNameMatches) {
    mismatches.push({ label: "门店名称", snapshot: order.storeNameInput, archive: order.device.store.name });
  }
  if (!order.snapshotChecks.serviceAddressMatches) {
    mismatches.push({ label: "服务地址", snapshot: order.serviceAddress, archive: order.device.store.address });
  }
  if (!order.snapshotChecks.productSeriesMatches) {
    mismatches.push({ label: "产品系列", snapshot: order.productSeries ?? "未填写", archive: order.device.productSeries });
  }
  if (!order.snapshotChecks.productModelMatches) {
    mismatches.push({ label: "产品型号", snapshot: order.productModel ?? "未填写", archive: order.device.model ?? "未填写" });
  }
  return mismatches;
}

function Pagination({
  page,
  pageSize,
  total,
  loading,
  onPageChange,
}: {
  page: number;
  pageSize: number;
  total: number;
  loading: boolean;
  onPageChange: (page: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  return (
    <div className="pagination-bar">
      <span>共 {total} 条，第 {page} / {totalPages} 页</span>
      <div className="row-actions">
        <button type="button" disabled={loading || page <= 1} onClick={() => onPageChange(page - 1)}>上一页</button>
        <button type="button" disabled={loading || page >= totalPages} onClick={() => onPageChange(page + 1)}>下一页</button>
      </div>
    </div>
  );
}

function RepairCard({ order }: { order: PendingRepairOrder }) {
  const mismatches = snapshotMismatches(order);
  const device = order.device;
  return (
    <article className="repair-card" data-testid={`pending-repair-${order.orderNo}`}>
      <header className="repair-card-head">
        <div>
          <strong className="repair-order-no">{order.orderNo}</strong>
          <span className="cell-subtext">
            {sourceLabel(order.source)} · 创建人：{order.creatorNameSnapshot} · 提交时间：{formatDateTime(order.createdAt)}
          </span>
        </div>
        <div className="repair-card-tags">
          <span className={`status-tag repair-status-${order.status.toLowerCase()}`}>{statusLabel(order.status)}</span>
          <span className="repair-photo-count">现场照片 {order.photoCount} 张</span>
        </div>
      </header>

      <div className="repair-grid">
        <section className="repair-section">
          <h3>客户填写资料快照</h3>
          <dl className="repair-kv">
            <div><dt>联系人</dt><dd>{order.contactName}</dd></div>
            <div><dt>联系电话</dt><dd>{order.contactPhone}</dd></div>
            <div><dt>门店名称</dt><dd>{order.storeNameInput}</dd></div>
            <div><dt>服务地址</dt><dd>{order.serviceAddress}</dd></div>
            <div>
              <dt>设备 SN（原始快照）</dt>
              <dd>
                {order.serialNoSnapshot}
                {order.normalizedSerialNo !== order.serialNoSnapshot ? (
                  <span className="cell-subtext">规范化匹配值：{order.normalizedSerialNo}</span>
                ) : null}
              </dd>
            </div>
            <div><dt>产品系列</dt><dd>{order.productSeries ?? "未填写"}</dd></div>
            <div><dt>产品型号</dt><dd>{order.productModel ?? "未填写"}</dd></div>
            <div><dt>期望上门时间</dt><dd>{formatDateTime(order.expectedVisitAt)}</dd></div>
            <div className="repair-kv-wide"><dt>故障描述</dt><dd>{order.faultDescription}</dd></div>
          </dl>
        </section>

        <section className="repair-section">
          <h3>SN 匹配与设备档案</h3>
          {order.snStatus === "UNMATCHED" || !device ? (
            <div className="repair-sn-state is-unmatched" data-testid="sn-status-unmatched">
              <strong>未匹配设备档案</strong>
              <p>客户填写的 SN 未匹配启用中的设备档案，当前未关联设备，待客服核对 SN 或关联已有设备。</p>
            </div>
          ) : (
            <>
              <div className={`repair-sn-state ${order.snStatus === "MATCHED_RETIRED" ? "is-retired" : "is-matched"}`}>
                <strong>{order.snStatus === "MATCHED_RETIRED" ? "已匹配设备已停用" : "已匹配启用设备"}</strong>
                <p>{order.snStatus === "MATCHED_RETIRED" ? "关联设备当前为停用状态，请客服核对后处理。" : "已按规范化 SN 精确匹配设备档案，请核对以下档案资料与客户填写快照。"}</p>
              </div>
              <dl className="repair-kv">
                <div><dt>设备编号</dt><dd>{device.deviceCode}</dd></div>
                <div><dt>档案 SN</dt><dd>{device.serialNo}</dd></div>
                <div><dt>档案产品系列</dt><dd>{device.productSeries}</dd></div>
                <div><dt>档案型号 / 品牌</dt><dd>{[device.model, device.brand].filter(Boolean).join(" / ") || "未填写"}</dd></div>
                <div>
                  <dt>所属客户</dt>
                  <dd>
                    {device.store.customer.name}（{device.store.customer.customerCode}）
                    {device.store.customer.status === "DISABLED" ? <span className="status-tag status-disabled customer-disabled-tag">客户已停用</span> : null}
                  </dd>
                </div>
                <div>
                  <dt>所属门店</dt>
                  <dd>
                    {device.store.name}（{device.store.storeCode}）
                    {device.store.status === "DISABLED" ? <span className="status-tag status-disabled customer-disabled-tag">门店已停用</span> : null}
                  </dd>
                </div>
                <div className="repair-kv-wide"><dt>档案地址</dt><dd>{device.store.address}</dd></div>
              </dl>
              {mismatches.length > 0 ? (
                <div className="repair-warning" data-testid="snapshot-mismatch">
                  <strong>资料核对提示：{mismatches.length} 项客户填写与设备档案不一致</strong>
                  <ul>
                    {mismatches.map((item) => (
                      <li key={item.label}>{item.label}：客户填写「{item.snapshot}」，档案「{item.archive}」</li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="repair-empty-hint">客户填写的门店、地址、产品系列和型号与设备档案一致。</p>
              )}
            </>
          )}
        </section>

        <section className="repair-section repair-kv-wide">
          <h3>疑似重复提示</h3>
          {order.duplicateHint.suspected ? (
            <div className="repair-warning" data-testid="duplicate-hint">
              <strong>疑似重复：发现 {order.duplicateHint.relatedOrders.length} 张同 SN 或同设备的未完成工单</strong>
              <p>系统不会自动合并或删除，请客服人工核对后按权限处理。</p>
              <ul className="repair-related-list">
                {order.duplicateHint.relatedOrders.map((related) => (
                  <li key={related.workOrderId}>
                    <strong>{related.orderNo}</strong>
                    <span>{statusLabel(related.status)}</span>
                    <span>{sourceLabel(related.source)}</span>
                    <span>{formatDateTime(related.createdAt)}</span>
                    <span className="repair-related-reason">{related.matchReasons.map(matchReasonLabel).join("、")}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="repair-empty-hint">未发现同 SN 或同设备的其他未完成工单。</p>
          )}
        </section>
      </div>
    </article>
  );
}

export function PendingRepairsClient({ initialList }: { initialList: PendingRepairListResult }) {
  const [list, setList] = useState(initialList);
  const [filterInput, setFilterInput] = useState<RepairFilter>(DEFAULT_FILTER);
  const [activeFilter, setActiveFilter] = useState<RepairFilter>(DEFAULT_FILTER);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadList(page: number, filter: RepairFilter) {
    setLoading(true);
    setError("");
    try {
      const data = await apiRequest<PendingRepairListResult>(`/api/v1/work-orders/pending?${repairParams(page, filter)}`);
      setList(data);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "加载待确认报修失败");
    } finally {
      setLoading(false);
    }
  }

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (filterInput.dateFrom && filterInput.dateTo && filterInput.dateTo < filterInput.dateFrom) {
      setError("结束日期不能早于开始日期");
      return;
    }
    const filter: RepairFilter = {
      status: filterInput.status,
      serialNo: filterInput.serialNo.trim(),
      dateFrom: filterInput.dateFrom,
      dateTo: filterInput.dateTo,
    };
    setActiveFilter(filter);
    await loadList(1, filter);
  }

  async function handleReset() {
    setFilterInput(DEFAULT_FILTER);
    setActiveFilter(DEFAULT_FILTER);
    await loadList(1, DEFAULT_FILTER);
  }

  return (
    <section className="archive-section">
      <form className="filter-bar" aria-label="待确认报修筛选" onSubmit={handleSearch}>
        <label>工单状态
          <select
            value={filterInput.status}
            onChange={(event) => setFilterInput({ ...filterInput, status: event.target.value })}
          >
            <option value="">全部状态</option>
            {WORK_ORDER_STATUSES.map((status) => (
              <option key={status} value={status}>{statusLabel(status)}</option>
            ))}
          </select>
        </label>
        <label>设备 SN
          <input
            value={filterInput.serialNo}
            onChange={(event) => setFilterInput({ ...filterInput, serialNo: event.target.value })}
            placeholder="输入 SN 或片段"
            maxLength={100}
          />
        </label>
        <label>开始日期
          <input
            type="date"
            value={filterInput.dateFrom}
            onChange={(event) => setFilterInput({ ...filterInput, dateFrom: event.target.value })}
          />
        </label>
        <label>结束日期
          <input
            type="date"
            value={filterInput.dateTo}
            onChange={(event) => setFilterInput({ ...filterInput, dateTo: event.target.value })}
          />
        </label>
        <button type="submit" disabled={loading}>查询</button>
        <button type="button" className="filter-reset" onClick={handleReset} disabled={loading}>重置</button>
      </form>
      {error ? <p role="alert" className="form-error">{error}</p> : null}

      {list.workOrders.length === 0 ? (
        <p className="empty-state">{loading ? "加载中…" : "暂无符合条件的报修"}</p>
      ) : (
        <div className="repair-list">
          {list.workOrders.map((order) => <RepairCard key={order.id} order={order} />)}
        </div>
      )}
      <Pagination
        page={list.page}
        pageSize={list.pageSize}
        total={list.total}
        loading={loading}
        onPageChange={(page) => { void loadList(page, activeFilter); }}
      />
    </section>
  );
}

"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import {
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_PRIORITY_LABELS,
  WORK_ORDER_SOURCE_LABELS,
  WORK_ORDER_STATUSES,
  WORK_ORDER_STATUS_LABELS,
  WORK_ORDER_TYPES,
} from "@/modules/work-orders/constants";
import type {
  WorkOrderListAssignee,
  WorkOrderListFilterOptions,
  WorkOrderListItem,
  WorkOrderListResult,
} from "@/modules/work-orders/list";

type WorkOrderFilter = {
  orderType: string;
  status: string;
  source: string;
  assigneeId: string;
  priority: string;
  storeId: string;
  serialNo: string;
  orderNo: string;
  dateFrom: string;
  dateTo: string;
};

const PAGE_SIZE = 20;
const EMPTY_FILTER: WorkOrderFilter = {
  orderType: "",
  status: "",
  source: "",
  assigneeId: "",
  priority: "",
  storeId: "",
  serialNo: "",
  orderNo: "",
  dateFrom: "",
  dateTo: "",
};

async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json() as { error?: { message?: string } };
  if (!response.ok) throw new Error(data.error?.message ?? "操作失败");
  return data as T;
}

function orderTypeLabel(orderType: WorkOrderListItem["orderType"]) {
  return WORK_ORDER_TYPES.find((item) => item.code === orderType)?.label ?? orderType;
}

function statusLabel(status: WorkOrderListItem["status"]) {
  return WORK_ORDER_STATUS_LABELS[status] ?? status;
}

function sourceLabel(source: WorkOrderListItem["source"]) {
  return WORK_ORDER_SOURCE_LABELS[source] ?? source;
}

function priorityLabel(priority: WorkOrderListItem["priority"]) {
  return WORK_ORDER_PRIORITY_LABELS[priority] ?? priority;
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

function assigneeLabel(assignee: WorkOrderListAssignee) {
  return `${assignee.name}（${assignee.username}${assignee.workerType === "OUTSOURCED" ? "，外包" : "，内部"}${assignee.status === "DISABLED" ? "，已停用" : ""}）`;
}

function storeOptionLabel(store: WorkOrderListFilterOptions["stores"][number]) {
  return `${store.name}（${store.storeCode}，${store.customer.name}${store.status === "DISABLED" ? "，已停用" : ""}）`;
}

function workOrderParams(page: number, filter: WorkOrderFilter) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (filter.orderType) params.set("orderType", filter.orderType);
  if (filter.status) params.set("status", filter.status);
  if (filter.source) params.set("source", filter.source);
  if (filter.assigneeId) params.set("assigneeId", filter.assigneeId);
  if (filter.priority) params.set("priority", filter.priority);
  if (filter.storeId) params.set("storeId", filter.storeId);
  if (filter.serialNo.trim()) params.set("serialNo", filter.serialNo.trim());
  if (filter.orderNo.trim()) params.set("orderNo", filter.orderNo.trim());
  if (filter.dateFrom) params.set("dateFrom", filter.dateFrom);
  if (filter.dateTo) params.set("dateTo", filter.dateTo);
  return params;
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

export function WorkOrdersClient({
  initialOrders,
  filterOptions,
}: {
  initialOrders: WorkOrderListResult;
  filterOptions: WorkOrderListFilterOptions;
}) {
  const [orderList, setOrderList] = useState(initialOrders);
  const [filterInput, setFilterInput] = useState<WorkOrderFilter>(EMPTY_FILTER);
  const [activeFilter, setActiveFilter] = useState<WorkOrderFilter>(EMPTY_FILTER);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function loadWorkOrders(page: number, filter: WorkOrderFilter) {
    setLoading(true);
    setError("");
    try {
      const data = await apiRequest<WorkOrderListResult>(`/api/v1/work-orders?${workOrderParams(page, filter)}`);
      setOrderList(data);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "加载工单列表失败");
    } finally {
      setLoading(false);
    }
  }

  async function searchWorkOrders(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filter: WorkOrderFilter = {
      orderType: filterInput.orderType,
      status: filterInput.status,
      source: filterInput.source,
      assigneeId: filterInput.assigneeId,
      priority: filterInput.priority,
      storeId: filterInput.storeId,
      serialNo: filterInput.serialNo.trim(),
      orderNo: filterInput.orderNo.trim(),
      dateFrom: filterInput.dateFrom,
      dateTo: filterInput.dateTo,
    };
    setActiveFilter(filter);
    await loadWorkOrders(1, filter);
  }

  async function resetWorkOrders() {
    setFilterInput(EMPTY_FILTER);
    setActiveFilter(EMPTY_FILTER);
    await loadWorkOrders(1, EMPTY_FILTER);
  }

  return (
    <div className="content-stack">
      <form className="filter-bar" aria-label="工单列表筛选" onSubmit={searchWorkOrders}>
        <label>工单类型
          <select
            value={filterInput.orderType}
            onChange={(event) => setFilterInput({ ...filterInput, orderType: event.target.value })}
          >
            <option value="">全部类型</option>
            {WORK_ORDER_TYPES.map((item) => (
              <option key={item.code} value={item.code}>{item.label}</option>
            ))}
          </select>
        </label>
        <label>工单状态
          <select
            value={filterInput.status}
            onChange={(event) => setFilterInput({ ...filterInput, status: event.target.value })}
          >
            <option value="">全部状态</option>
            {WORK_ORDER_STATUSES.map((status) => (
              <option key={status} value={status}>{WORK_ORDER_STATUS_LABELS[status]}</option>
            ))}
          </select>
        </label>
        <label>来源
          <select
            value={filterInput.source}
            onChange={(event) => setFilterInput({ ...filterInput, source: event.target.value })}
          >
            <option value="">全部来源</option>
            {Object.entries(WORK_ORDER_SOURCE_LABELS).map(([code, label]) => (
              <option key={code} value={code}>{label}</option>
            ))}
          </select>
        </label>
        <label>负责人
          <select
            value={filterInput.assigneeId}
            onChange={(event) => setFilterInput({ ...filterInput, assigneeId: event.target.value })}
          >
            <option value="">全部负责人</option>
            {filterOptions.assignees.map((assignee) => (
              <option key={assignee.id} value={assignee.id}>{assigneeLabel(assignee)}</option>
            ))}
          </select>
        </label>
        <label>优先级
          <select
            value={filterInput.priority}
            onChange={(event) => setFilterInput({ ...filterInput, priority: event.target.value })}
          >
            <option value="">全部优先级</option>
            {WORK_ORDER_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>{WORK_ORDER_PRIORITY_LABELS[priority]}</option>
            ))}
          </select>
        </label>
        <label>所属门店
          <select
            value={filterInput.storeId}
            onChange={(event) => setFilterInput({ ...filterInput, storeId: event.target.value })}
          >
            <option value="">全部门店</option>
            {filterOptions.stores.map((store) => (
              <option key={store.id} value={store.id}>{storeOptionLabel(store)}</option>
            ))}
          </select>
        </label>
        <label>设备 SN
          <input
            value={filterInput.serialNo}
            onChange={(event) => setFilterInput({ ...filterInput, serialNo: event.target.value })}
            maxLength={100}
            placeholder="设备 SN 快照或档案 SN"
          />
        </label>
        <label>工单编号
          <input
            value={filterInput.orderNo}
            onChange={(event) => setFilterInput({ ...filterInput, orderNo: event.target.value })}
            maxLength={100}
            placeholder="例如 WO-20261223-ABC123"
          />
        </label>
        <label>创建开始日期
          <input
            type="date"
            value={filterInput.dateFrom}
            onChange={(event) => setFilterInput({ ...filterInput, dateFrom: event.target.value })}
          />
        </label>
        <label>创建结束日期
          <input
            type="date"
            value={filterInput.dateTo}
            onChange={(event) => setFilterInput({ ...filterInput, dateTo: event.target.value })}
          />
        </label>
        <button type="submit" disabled={loading}>查询</button>
        <button type="button" className="filter-reset" disabled={loading} onClick={resetWorkOrders}>重置</button>
      </form>

      {error && <p role="alert" className="form-error">{error}</p>}

      <div className="table-scroll">
        <table className="user-table work-order-table">
          <thead>
            <tr>
              <th>工单编号</th>
              <th>类型</th>
              <th>状态</th>
              <th>来源</th>
              <th>优先级</th>
              <th>设备 SN</th>
              <th>客户 / 门店</th>
              <th>负责人</th>
              <th>创建人</th>
              <th>创建时间</th>
              <th>期望上门时间</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={11} className="empty-state">加载工单列表中…</td>
              </tr>
            ) : orderList.workOrders.length === 0 ? (
              <tr>
                <td colSpan={11} className="empty-state">暂无符合条件的工单</td>
              </tr>
            ) : (
              orderList.workOrders.map((order) => (
                <tr key={order.id}>
                  <td>
                    <Link href={`/admin/work-orders/${order.id}`}>{order.orderNo}</Link>
                  </td>
                  <td>{orderTypeLabel(order.orderType)}</td>
                  <td>{statusLabel(order.status)}</td>
                  <td>{sourceLabel(order.source)}</td>
                  <td>{priorityLabel(order.priority)}</td>
                  <td>
                    {order.serialNoSnapshot}
                    <span className="cell-subtext">
                      {order.device ? order.device.deviceCode : "未匹配设备档案"}
                    </span>
                  </td>
                  <td>
                    {order.customer?.name ?? "未关联客户"}
                    <span className="cell-subtext">
                      {order.store?.name ?? order.storeNameInput}
                    </span>
                  </td>
                  <td>
                    {order.assignee ? assigneeLabel(order.assignee) : "未分派"}
                  </td>
                  <td>{order.creatorNameSnapshot}</td>
                  <td>{formatDateTime(order.createdAt)}</td>
                  <td>{formatDateTime(order.expectedVisitAt)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <Pagination
        page={orderList.page}
        pageSize={orderList.pageSize}
        total={orderList.total}
        loading={loading}
        onPageChange={(page) => void loadWorkOrders(page, activeFilter)}
      />
    </div>
  );
}

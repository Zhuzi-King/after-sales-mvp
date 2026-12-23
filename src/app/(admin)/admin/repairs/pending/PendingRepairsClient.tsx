"use client";

import { useState, type FormEvent } from "react";
import {
  HANDLING_METHOD_LABELS,
  HANDLING_METHODS,
  SERVICE_TYPE_LABELS,
  SERVICE_TYPES,
  WORK_ORDER_CANCEL_TYPE_LABELS,
  WORK_ORDER_CANCEL_TYPES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_PRIORITY_LABELS,
  WORK_ORDER_SOURCE_LABELS,
  WORK_ORDER_STATUSES,
  WORK_ORDER_STATUS_LABELS,
  type WorkOrderCancelTypeCode,
  type WorkOrderPriorityCode,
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

type ReviewFormValues = {
  contactName: string;
  contactPhone: string;
  storeNameInput: string;
  serviceAddress: string;
  serialNoSnapshot: string;
  productSeries: string;
  productModel: string;
  faultDescription: string;
  expectedVisitAt: string;
  priority: WorkOrderPriorityCode;
  serviceType: string;
  handlingMethod: string;
  feeAmount: string;
};

type DeviceSearchItem = {
  id: string;
  deviceCode: string;
  serialNo: string;
  productSeries: string;
  status: "ACTIVE" | "RETIRED";
  store: {
    id: string;
    name: string;
    customer: { id: string; name: string };
  };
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

function toLocalDateTimeInput(value: string | null) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const shifted = new Date(date.getTime() + 8 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 16);
}

function toReviewFormValues(order: PendingRepairOrder): ReviewFormValues {
  return {
    contactName: order.contactName,
    contactPhone: order.contactPhone,
    storeNameInput: order.storeNameInput,
    serviceAddress: order.serviceAddress,
    serialNoSnapshot: order.serialNoSnapshot,
    productSeries: order.productSeries ?? "",
    productModel: order.productModel ?? "",
    faultDescription: order.faultDescription,
    expectedVisitAt: toLocalDateTimeInput(order.expectedVisitAt),
    priority: order.priority,
    serviceType: order.serviceType ?? "",
    handlingMethod: order.handlingMethod ?? "",
    feeAmount: order.feeAmount ?? "",
  };
}

function buildReviewPayload(
  order: PendingRepairOrder,
  values: ReviewFormValues,
  extra?: { deviceId?: string },
) {
  return {
    version: order.version,
    contactName: values.contactName.trim(),
    contactPhone: values.contactPhone.trim(),
    storeNameInput: values.storeNameInput.trim(),
    serviceAddress: values.serviceAddress.trim(),
    serialNoSnapshot: values.serialNoSnapshot.trim(),
    productSeries: values.productSeries.trim() || null,
    productModel: values.productModel.trim() || null,
    faultDescription: values.faultDescription.trim(),
    expectedVisitAt: values.expectedVisitAt || null,
    priority: values.priority,
    serviceType: values.serviceType || null,
    handlingMethod: values.handlingMethod || null,
    feeAmount: values.feeAmount.trim() || null,
    ...(extra?.deviceId ? { deviceId: extra.deviceId } : {}),
  };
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

function RepairReviewEditor({
  order,
  onSaved,
  onFinished,
  onConfirmFailure,
}: {
  order: PendingRepairOrder;
  onSaved: (message: string) => Promise<void>;
  onFinished: (message: string) => Promise<void>;
  onConfirmFailure: (message: string) => Promise<void>;
}) {
  const [values, setValues] = useState<ReviewFormValues>(() => toReviewFormValues(order));
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState("");
  const [deviceQuery, setDeviceQuery] = useState("");
  const [devices, setDevices] = useState<DeviceSearchItem[]>([]);
  const [deviceSearched, setDeviceSearched] = useState(false);
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [cancelType, setCancelType] = useState<WorkOrderCancelTypeCode>("DUPLICATE");
  const [cancelReason, setCancelReason] = useState("");
  const actionPending = saving || confirming || cancelling || linking;

  function updateValue(field: keyof ReviewFormValues, value: string) {
    setValues((previous) => ({ ...previous, [field]: value }));
  }

  async function saveOrder(extra?: { deviceId?: string }) {
    const response = await apiRequest<{ workOrder: PendingRepairOrder }>(`/api/v1/work-orders/${order.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(buildReviewPayload(order, values, extra)),
    });
    return response.workOrder;
  }

  async function handleSave() {
    setSaving(true);
    setError("");
    try {
      const updated = await saveOrder();
      await onSaved(`工单 ${updated.orderNo} 资料已保存`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存资料失败，请稍后重试");
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirm() {
    setConfirming(true);
    setError("");
    let saved: PendingRepairOrder;
    try {
      saved = await saveOrder();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "保存资料失败，请稍后重试");
      setConfirming(false);
      return;
    }
    try {
      const response = await apiRequest<{ workOrder: PendingRepairOrder }>(
        `/api/v1/work-orders/${order.id}/confirm`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: saved.version }),
        },
      );
      await onFinished(`工单 ${response.workOrder.orderNo} 已确认，进入待分派`);
    } catch (confirmError) {
      await onConfirmFailure(confirmError instanceof Error ? confirmError.message : "确认失败，请稍后重试");
    } finally {
      setConfirming(false);
    }
  }

  async function handleLinkDevice(deviceId: string) {
    setLinking(true);
    setError("");
    try {
      const updated = await saveOrder({ deviceId });
      await onSaved(`工单 ${updated.orderNo} 已关联设备 ${updated.device?.deviceCode ?? ""}`.trim());
    } catch (linkError) {
      setError(linkError instanceof Error ? linkError.message : "关联设备失败，请稍后重试");
    } finally {
      setLinking(false);
    }
  }

  async function handleDeviceSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDeviceLoading(true);
    setError("");
    try {
      const params = new URLSearchParams({ status: "ACTIVE", pageSize: "10" });
      if (deviceQuery.trim()) params.set("query", deviceQuery.trim());
      const data = await apiRequest<{ devices: DeviceSearchItem[] }>(`/api/v1/devices?${params.toString()}`);
      setDevices(data.devices);
      setDeviceSearched(true);
    } catch (searchError) {
      setError(searchError instanceof Error ? searchError.message : "搜索设备失败，请稍后重试");
    } finally {
      setDeviceLoading(false);
    }
  }

  async function handleCancel() {
    const reason = cancelReason.trim();
    if (reason.length < 2) {
      setError("请填写作废原因（至少 2 个字符）");
      return;
    }
    setCancelling(true);
    setError("");
    try {
      const response = await apiRequest<{ workOrder: PendingRepairOrder }>(
        `/api/v1/work-orders/${order.id}/cancel`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: order.version, cancelType, cancelReason: reason }),
        },
      );
      await onFinished(`工单 ${response.workOrder.orderNo} 已作废`);
    } catch (cancelError) {
      setError(cancelError instanceof Error ? cancelError.message : "作废失败，请稍后重试");
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="repair-editor" data-testid={`review-editor-${order.orderNo}`}>
      {error ? <p role="alert" className="form-error">{error}</p> : null}

      <form
        className="user-form repair-editor-form"
        onSubmit={(event) => {
          event.preventDefault();
          void handleSave();
        }}
      >
        <label>联系人
          <input value={values.contactName} onChange={(event) => updateValue("contactName", event.target.value)} required maxLength={50} />
        </label>
        <label>联系电话
          <input value={values.contactPhone} onChange={(event) => updateValue("contactPhone", event.target.value)} required maxLength={32} />
        </label>
        <label>门店名称
          <input value={values.storeNameInput} onChange={(event) => updateValue("storeNameInput", event.target.value)} required maxLength={200} />
        </label>
        <label>服务地址
          <input value={values.serviceAddress} onChange={(event) => updateValue("serviceAddress", event.target.value)} required maxLength={200} />
        </label>
        <label>设备 SN
          <input value={values.serialNoSnapshot} onChange={(event) => updateValue("serialNoSnapshot", event.target.value)} required maxLength={100} />
        </label>
        <label>产品系列
          <input value={values.productSeries} onChange={(event) => updateValue("productSeries", event.target.value)} maxLength={100} placeholder="确认进入待分派前必填" />
        </label>
        <label>产品型号
          <input value={values.productModel} onChange={(event) => updateValue("productModel", event.target.value)} maxLength={100} placeholder="可空" />
        </label>
        <label>期望上门时间
          <input type="datetime-local" value={values.expectedVisitAt} onChange={(event) => updateValue("expectedVisitAt", event.target.value)} />
        </label>
        <label>优先级
          <select value={values.priority} onChange={(event) => updateValue("priority", event.target.value)}>
            {WORK_ORDER_PRIORITIES.map((priority) => (
              <option key={priority} value={priority}>{WORK_ORDER_PRIORITY_LABELS[priority]}</option>
            ))}
          </select>
        </label>
        <label>服务类型
          <select value={values.serviceType} onChange={(event) => updateValue("serviceType", event.target.value)}>
            <option value="">请选择</option>
            {SERVICE_TYPES.map((serviceType) => (
              <option key={serviceType} value={serviceType}>{SERVICE_TYPE_LABELS[serviceType]}</option>
            ))}
          </select>
        </label>
        <label>处理方式
          <select value={values.handlingMethod} onChange={(event) => updateValue("handlingMethod", event.target.value)}>
            <option value="">请选择</option>
            {HANDLING_METHODS.map((method) => (
              <option key={method} value={method}>{HANDLING_METHOD_LABELS[method]}</option>
            ))}
          </select>
        </label>
        <label>约定费用（元）
          <input value={values.feeAmount} onChange={(event) => updateValue("feeAmount", event.target.value)} inputMode="decimal" placeholder="可空，例如 120.00" />
        </label>
        <label className="form-field-wide">故障描述
          <textarea value={values.faultDescription} onChange={(event) => updateValue("faultDescription", event.target.value)} required rows={3} maxLength={2000} />
        </label>
        <div className="form-field-wide repair-editor-actions">
          <button type="submit" disabled={actionPending}>{saving ? "保存中..." : "保存资料"}</button>
          <button
            type="button"
            className="repair-confirm-button"
            onClick={() => void handleConfirm()}
            disabled={actionPending}
          >
            {confirming ? "确认中..." : "确认进入待分派"}
          </button>
        </div>
      </form>

      <section className="repair-editor-section" aria-label="关联设备档案">
        <h4>关联设备档案</h4>
        <p className="repair-empty-hint">
          保存修正后的设备 SN 会自动匹配启用中的设备档案；也可搜索并手动关联 SN 一致的启用设备。
        </p>
        <p className="repair-linked-device">
          当前关联：
          {order.device
            ? `${order.device.serialNo}（${order.device.deviceCode}）· ${order.device.store.name}${order.device.status === "RETIRED" ? " · 设备已停用" : ""}`
            : "未关联设备档案"}
        </p>
        <form className="repair-device-search" onSubmit={handleDeviceSearch}>
          <input
            value={deviceQuery}
            onChange={(event) => setDeviceQuery(event.target.value)}
            placeholder="设备 SN、设备编号、门店或客户"
            maxLength={100}
            aria-label="搜索启用设备"
          />
          <button type="submit" disabled={actionPending || deviceLoading}>
            {deviceLoading ? "搜索中..." : "搜索启用设备"}
          </button>
        </form>
        {deviceSearched ? (
          devices.length === 0 ? (
            <p className="repair-empty-hint">未找到启用中的设备档案。</p>
          ) : (
            <ul className="repair-device-results">
              {devices.map((device) => (
                <li key={device.id}>
                  <span>{device.serialNo}（{device.deviceCode}）· {device.store.name}（{device.store.customer.name}）</span>
                  <button type="button" onClick={() => void handleLinkDevice(device.id)} disabled={actionPending}>
                    {linking ? "关联中..." : "关联此设备"}
                  </button>
                </li>
              ))}
            </ul>
          )
        ) : null}
      </section>

      <section className="repair-editor-section repair-cancel-section" aria-label="作废工单">
        <h4>作废工单</h4>
        <p className="repair-empty-hint">作废后工单进入已取消终态，不能恢复；作废类型、原因与操作人会记录在工单历史中。</p>
        <div className="repair-cancel-form">
          <label>作废类型
            <select
              value={cancelType}
              onChange={(event) => setCancelType(event.target.value as WorkOrderCancelTypeCode)}
            >
              {WORK_ORDER_CANCEL_TYPES.map((type) => (
                <option key={type} value={type}>{WORK_ORDER_CANCEL_TYPE_LABELS[type]}</option>
              ))}
            </select>
          </label>
          <label>作废原因
            <input
              value={cancelReason}
              onChange={(event) => setCancelReason(event.target.value)}
              maxLength={500}
              placeholder="请填写作废原因（至少 2 个字符）"
            />
          </label>
          <button
            type="button"
            className="repair-cancel-button"
            onClick={() => void handleCancel()}
            disabled={actionPending}
          >
            {cancelling ? "作废中..." : "作废工单"}
          </button>
        </div>
      </section>
    </div>
  );
}

function RepairCard({
  order,
  expanded,
  onToggle,
  onSaved,
  onFinished,
  onConfirmFailure,
}: {
  order: PendingRepairOrder;
  expanded: boolean;
  onToggle: () => void;
  onSaved: (message: string) => Promise<void>;
  onFinished: (message: string) => Promise<void>;
  onConfirmFailure: (message: string) => Promise<void>;
}) {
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
          {order.status === "PENDING_CONFIRM" ? (
            <button
              type="button"
              className="repair-review-toggle"
              onClick={onToggle}
              aria-expanded={expanded}
              data-testid={`review-toggle-${order.orderNo}`}
            >
              {expanded ? "收起处理" : "处理工单"}
            </button>
          ) : null}
        </div>
      </header>

      {order.status === "CANCELLED" && order.cancelReason ? (
        <p className="repair-cancel-note" data-testid={`cancel-info-${order.orderNo}`}>
          作废原因（{order.cancelType ? WORK_ORDER_CANCEL_TYPE_LABELS[order.cancelType] : "未分类"}）：{order.cancelReason}
        </p>
      ) : null}
      {order.confirmedAt ? (
        <p className="repair-confirm-note">客服确认时间：{formatDateTime(order.confirmedAt)}</p>
      ) : null}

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
            <div><dt>优先级</dt><dd>{WORK_ORDER_PRIORITY_LABELS[order.priority] ?? order.priority}</dd></div>
            <div><dt>服务类型</dt><dd>{order.serviceType ? SERVICE_TYPE_LABELS[order.serviceType] : "未填写"}</dd></div>
            <div><dt>处理方式</dt><dd>{order.handlingMethod ? HANDLING_METHOD_LABELS[order.handlingMethod] : "未填写"}</dd></div>
            <div><dt>约定费用</dt><dd>{order.feeAmount ? `¥${order.feeAmount}` : "未填写"}</dd></div>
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

      {order.status === "PENDING_CONFIRM" && expanded ? (
        <RepairReviewEditor
          key={`${order.id}-${order.version}`}
          order={order}
          onSaved={onSaved}
          onFinished={onFinished}
          onConfirmFailure={onConfirmFailure}
        />
      ) : null}
    </article>
  );
}

export function PendingRepairsClient({ initialList }: { initialList: PendingRepairListResult }) {
  const [list, setList] = useState(initialList);
  const [filterInput, setFilterInput] = useState<RepairFilter>(DEFAULT_FILTER);
  const [activeFilter, setActiveFilter] = useState<RepairFilter>(DEFAULT_FILTER);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; message: string } | null>(null);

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

  async function handleSaved(message: string) {
    setNotice({ kind: "success", message });
    await loadList(list.page, activeFilter);
  }

  async function handleFinished(message: string) {
    setExpandedId(null);
    setNotice({ kind: "success", message });
    await loadList(list.page, activeFilter);
  }

  async function handleConfirmFailure(message: string) {
    setNotice({ kind: "error", message });
    await loadList(list.page, activeFilter);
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
    setExpandedId(null);
    setNotice(null);
    await loadList(1, filter);
  }

  async function handleReset() {
    setFilterInput(DEFAULT_FILTER);
    setActiveFilter(DEFAULT_FILTER);
    setExpandedId(null);
    setNotice(null);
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
      {notice ? (
        <p role={notice.kind === "error" ? "alert" : "status"} className={notice.kind === "error" ? "form-error" : "form-notice"}>
          {notice.message}
        </p>
      ) : null}

      {list.workOrders.length === 0 ? (
        <p className="empty-state">{loading ? "加载中…" : "暂无符合条件的报修"}</p>
      ) : (
        <div className="repair-list">
          {list.workOrders.map((order) => (
            <RepairCard
              key={order.id}
              order={order}
              expanded={expandedId === order.id}
              onToggle={() => setExpandedId((current) => (current === order.id ? null : order.id))}
              onSaved={handleSaved}
              onFinished={handleFinished}
              onConfirmFailure={handleConfirmFailure}
            />
          ))}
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

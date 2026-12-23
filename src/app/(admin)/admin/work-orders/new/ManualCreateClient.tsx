"use client";

import { DuplicateHintNotice } from "@/components/DuplicateHintNotice";
import { createClientUuid } from "@/lib/client-uuid";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  HANDLING_METHOD_LABELS,
  HANDLING_METHODS,
  SERVICE_TYPE_LABELS,
  SERVICE_TYPES,
  WORK_ORDER_PRIORITIES,
  WORK_ORDER_PRIORITY_LABELS,
  WORK_ORDER_TYPES,
  type WorkOrderPriorityCode,
} from "@/modules/work-orders/constants";
import {
  WORK_ORDER_TASK_LABELS,
  WORK_ORDER_TYPE_LABELS,
  type ManualWorkOrderTypeCode,
} from "@/modules/work-orders/manual-create";
import type { PendingRepairOrder } from "@/modules/work-orders/pending-review";

type CustomerOption = {
  id: string;
  customerCode: string;
  name: string;
  contactName: string | null;
  contactPhone: string | null;
};

type StoreOption = {
  id: string;
  customerId: string;
  storeCode: string;
  name: string;
  address: string;
  contactName: string | null;
  contactPhone: string | null;
};

type DeviceOption = {
  id: string;
  deviceCode: string;
  serialNo: string;
  brand: string | null;
  productSeries: string;
  model: string | null;
};

async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json() as { error?: { message?: string } };
  if (!response.ok) throw new Error(data.error?.message ?? "操作失败");
  return data as T;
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

export function ManualCreateClient() {
  const [customers, setCustomers] = useState<CustomerOption[]>([]);
  const [stores, setStores] = useState<StoreOption[]>([]);
  const [devices, setDevices] = useState<DeviceOption[]>([]);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [storesLoading, setStoresLoading] = useState(false);
  const [devicesLoading, setDevicesLoading] = useState(false);
  const [customerId, setCustomerId] = useState("");
  const [storeId, setStoreId] = useState("");
  const [deviceId, setDeviceId] = useState("");
  const [orderType, setOrderType] = useState<ManualWorkOrderTypeCode>("REPAIR");
  const [contactName, setContactName] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [storeNameInput, setStoreNameInput] = useState("");
  const [serviceAddress, setServiceAddress] = useState("");
  const [faultDescription, setFaultDescription] = useState("");
  const [expectedVisitAt, setExpectedVisitAt] = useState("");
  const [priority, setPriority] = useState<WorkOrderPriorityCode>("NORMAL");
  const [serviceType, setServiceType] = useState("");
  const [handlingMethod, setHandlingMethod] = useState("ONSITE");
  const [feeAmount, setFeeAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [createdOrder, setCreatedOrder] = useState<PendingRepairOrder | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  function getIdempotencyKey() {
    if (!idempotencyKeyRef.current) idempotencyKeyRef.current = createClientUuid();
    return idempotencyKeyRef.current;
  }

  useEffect(() => {
    let cancelled = false;
    async function loadCustomers() {
      setCustomersLoading(true);
      try {
        const data = await apiRequest<{ customers: CustomerOption[] }>("/api/v1/customers/options?limit=200");
        if (!cancelled) setCustomers(data.customers);
      } catch (loadError) {
        if (!cancelled) setError(loadError instanceof Error ? loadError.message : "加载客户列表失败");
      } finally {
        if (!cancelled) setCustomersLoading(false);
      }
    }
    void loadCustomers();
    return () => {
      cancelled = true;
    };
  }, []);

  const selectedCustomer = customers.find((customer) => customer.id === customerId) ?? null;
  const selectedDevice = devices.find((device) => device.id === deviceId) ?? null;
  const taskLabel = WORK_ORDER_TASK_LABELS[orderType];

  async function handleCustomerChange(nextCustomerId: string) {
    setCustomerId(nextCustomerId);
    setStoreId("");
    setStores([]);
    setDeviceId("");
    setDevices([]);
    setStoreNameInput("");
    setServiceAddress("");
    setContactName("");
    setContactPhone("");
    setError("");
    if (!nextCustomerId) return;
    setStoresLoading(true);
    try {
      const data = await apiRequest<{ stores: StoreOption[] }>(
        `/api/v1/stores/options?customerId=${encodeURIComponent(nextCustomerId)}&limit=200`,
      );
      setStores(data.stores);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "加载门店列表失败");
    } finally {
      setStoresLoading(false);
    }
  }

  async function handleStoreChange(nextStoreId: string) {
    setStoreId(nextStoreId);
    setDeviceId("");
    setDevices([]);
    setError("");
    if (!nextStoreId) return;
    const store = stores.find((item) => item.id === nextStoreId);
    if (store) {
      setStoreNameInput(store.name);
      setServiceAddress(store.address);
      setContactName(store.contactName ?? selectedCustomer?.contactName ?? "");
      setContactPhone(store.contactPhone ?? selectedCustomer?.contactPhone ?? "");
    }
    setDevicesLoading(true);
    try {
      const data = await apiRequest<{ devices: DeviceOption[] }>(
        `/api/v1/devices?storeId=${encodeURIComponent(nextStoreId)}&status=ACTIVE&pageSize=100`,
      );
      setDevices(data.devices);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "加载设备列表失败");
    } finally {
      setDevicesLoading(false);
    }
  }

  function handleTypeChange(nextType: ManualWorkOrderTypeCode) {
    setOrderType(nextType);
    if (nextType !== "REPAIR") setServiceType("");
    if (nextType === "INSPECTION") setFeeAmount("");
  }

  function resetForm() {
    idempotencyKeyRef.current = null;
    setCustomerId("");
    setStores([]);
    setStoreId("");
    setDevices([]);
    setDeviceId("");
    setContactName("");
    setContactPhone("");
    setStoreNameInput("");
    setServiceAddress("");
    setFaultDescription("");
    setExpectedVisitAt("");
    setPriority("NORMAL");
    setServiceType("");
    setHandlingMethod("ONSITE");
    setFeeAmount("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!customerId || !storeId || !deviceId) {
      setError("请先选择客户、门店和设备");
      return;
    }
    setSubmitting(true);
    setError("");
    setNotice("");
    setCreatedOrder(null);
    try {
      const response = await apiRequest<{ workOrder: PendingRepairOrder }>("/api/v1/work-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: getIdempotencyKey(),
          orderType,
          customerId,
          storeId,
          deviceId,
          contactName: contactName.trim(),
          contactPhone: contactPhone.trim(),
          storeNameInput: storeNameInput.trim(),
          serviceAddress: serviceAddress.trim(),
          faultDescription: faultDescription.trim(),
          expectedVisitAt: expectedVisitAt || null,
          priority,
          serviceType: orderType === "REPAIR" ? (serviceType || null) : null,
          handlingMethod: handlingMethod || "ONSITE",
          feeAmount: orderType === "INSPECTION" ? null : (feeAmount.trim() || null),
        }),
      });
      setCreatedOrder(response.workOrder);
      setNotice(`已创建${WORK_ORDER_TYPE_LABELS[response.workOrder.orderType]} ${response.workOrder.orderNo}，状态：待分派`);
      resetForm();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "创建工单失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="manual-page">
      {notice ? <p role="status" className="form-notice">{notice}</p> : null}
      {createdOrder ? (
        <section className="manual-created-card" aria-label="已创建工单摘要" data-testid="manual-created-summary">
          <h2>已创建工单摘要</h2>
          <dl className="repair-kv">
            <div><dt>工单编号</dt><dd>{createdOrder.orderNo}</dd></div>
            <div><dt>工单类型</dt><dd>{WORK_ORDER_TYPE_LABELS[createdOrder.orderType]}</dd></div>
            <div><dt>当前状态</dt><dd>待分派</dd></div>
            <div><dt>设备 SN</dt><dd>{createdOrder.serialNoSnapshot}</dd></div>
            <div><dt>产品系列</dt><dd>{createdOrder.productSeries ?? "未填写"}</dd></div>
            <div><dt>产品型号</dt><dd>{createdOrder.productModel ?? "未填写"}</dd></div>
            <div><dt>门店名称</dt><dd>{createdOrder.storeNameInput}</dd></div>
            <div><dt>服务地址</dt><dd>{createdOrder.serviceAddress}</dd></div>
            <div><dt>联系人</dt><dd>{createdOrder.contactName}</dd></div>
            <div><dt>联系电话</dt><dd>{createdOrder.contactPhone}</dd></div>
            <div><dt>服务类型</dt><dd>{createdOrder.serviceType ? SERVICE_TYPE_LABELS[createdOrder.serviceType] : "不适用"}</dd></div>
            <div><dt>处理方式</dt><dd>{createdOrder.handlingMethod ? HANDLING_METHOD_LABELS[createdOrder.handlingMethod] : "未填写"}</dd></div>
            <div><dt>约定费用</dt><dd>{createdOrder.feeAmount ? `¥${createdOrder.feeAmount}` : "未填写"}</dd></div>
            <div><dt>期望上门时间</dt><dd>{formatDateTime(createdOrder.expectedVisitAt)}</dd></div>
            <div className="repair-kv-wide"><dt>{WORK_ORDER_TASK_LABELS[createdOrder.orderType]}</dt><dd>{createdOrder.faultDescription}</dd></div>
          </dl>
          <div className="created-duplicate-block">
            <h3>疑似重复提示</h3>
            <DuplicateHintNotice hint={createdOrder.duplicateHint} />
          </div>
        </section>
      ) : null}

      <section className="manual-form-card" aria-labelledby="manual-create-title">
        <h2 id="manual-create-title">填写工单信息</h2>
        <p className="manual-form-note">
          客户、门店、设备均来自启用的基础档案；设备 SN、产品系列和型号随工单保存为快照。维修工单必须选择服务类型和处理方式；巡检与安装不适用服务类型，处理方式默认现场处理，巡检不适用费用。
        </p>
        <form className="user-form" onSubmit={handleSubmit} aria-label="手工创建工单表单">
          <label>工单类型
            <select
              value={orderType}
              onChange={(event) => handleTypeChange(event.target.value as ManualWorkOrderTypeCode)}
            >
              {WORK_ORDER_TYPES.map((type) => (
                <option key={type.code} value={type.code}>{type.label}</option>
              ))}
            </select>
          </label>
          <label>客户
            <select
              value={customerId}
              onChange={(event) => void handleCustomerChange(event.target.value)}
              disabled={customersLoading || submitting}
              required
            >
              <option value="" disabled>{customersLoading ? "加载客户中…" : "请选择启用客户"}</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>{customer.name}（{customer.customerCode}）</option>
              ))}
            </select>
          </label>
          <label>门店
            <select
              value={storeId}
              onChange={(event) => void handleStoreChange(event.target.value)}
              disabled={!customerId || storesLoading || submitting}
              required
            >
              <option value="" disabled>
                {!customerId ? "请先选择客户" : storesLoading ? "加载门店中…" : stores.length === 0 ? "该客户暂无启用门店" : "请选择启用门店"}
              </option>
              {stores.map((store) => (
                <option key={store.id} value={store.id}>{store.name}（{store.storeCode}）</option>
              ))}
            </select>
          </label>
          <label>设备
            <select
              value={deviceId}
              onChange={(event) => setDeviceId(event.target.value)}
              disabled={!storeId || devicesLoading || submitting}
              required
            >
              <option value="" disabled>
                {!storeId ? "请先选择门店" : devicesLoading ? "加载设备中…" : devices.length === 0 ? "该门店暂无启用设备" : "请选择启用设备"}
              </option>
              {devices.map((device) => (
                <option key={device.id} value={device.id}>{device.serialNo}（{device.deviceCode}）</option>
              ))}
            </select>
          </label>
          <div className="form-field-wide">
            {selectedDevice ? (
              <div className="manual-device-summary" data-testid="manual-device-summary">
                <strong>已选设备：{selectedDevice.serialNo}（{selectedDevice.deviceCode}）</strong>
                <span>产品系列：{selectedDevice.productSeries} · 型号：{selectedDevice.model ?? "未填写"} · 品牌：{selectedDevice.brand ?? "未填写"}</span>
              </div>
            ) : (
              <p className="manual-form-note">选择设备后将显示该设备的 SN、产品系列和型号快照。</p>
            )}
          </div>
          <label>联系人
            <input value={contactName} onChange={(event) => setContactName(event.target.value)} required maxLength={50} />
          </label>
          <label>联系电话
            <input value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} required maxLength={32} />
          </label>
          <label>门店名称
            <input value={storeNameInput} onChange={(event) => setStoreNameInput(event.target.value)} required maxLength={200} />
          </label>
          <label>服务地址
            <input value={serviceAddress} onChange={(event) => setServiceAddress(event.target.value)} required maxLength={200} />
          </label>
          <label>期望上门时间
            <input type="datetime-local" value={expectedVisitAt} onChange={(event) => setExpectedVisitAt(event.target.value)} />
          </label>
          <label>优先级
            <select value={priority} onChange={(event) => setPriority(event.target.value as WorkOrderPriorityCode)}>
              {WORK_ORDER_PRIORITIES.map((item) => (
                <option key={item} value={item}>{WORK_ORDER_PRIORITY_LABELS[item]}</option>
              ))}
            </select>
          </label>
          {orderType === "REPAIR" ? (
            <label>服务类型
              <select value={serviceType} onChange={(event) => setServiceType(event.target.value)} required>
                <option value="" disabled>请选择服务类型</option>
                {SERVICE_TYPES.map((item) => (
                  <option key={item} value={item}>{SERVICE_TYPE_LABELS[item]}</option>
                ))}
              </select>
            </label>
          ) : null}
          <label>处理方式{orderType !== "REPAIR" ? "（默认现场处理）" : ""}
            <select value={handlingMethod} onChange={(event) => setHandlingMethod(event.target.value)}>
              {HANDLING_METHODS.map((item) => (
                <option key={item} value={item}>{HANDLING_METHOD_LABELS[item]}</option>
              ))}
            </select>
          </label>
          {orderType === "INSPECTION" ? (
            <div className="form-field-wide">
              <p className="manual-form-note">巡检工单不适用服务类型和费用；处理方式默认现场处理。</p>
            </div>
          ) : (
            <label>约定费用（元）
              <input value={feeAmount} onChange={(event) => setFeeAmount(event.target.value)} inputMode="decimal" placeholder="可空，例如 120.00；0 表示免费" />
            </label>
          )}
          <label className="form-field-wide">{taskLabel}
            <textarea
              value={faultDescription}
              onChange={(event) => setFaultDescription(event.target.value)}
              required
              rows={4}
              maxLength={2000}
              placeholder={`请填写${taskLabel}`}
            />
          </label>
          <div className="form-field-wide form-actions">
            <button type="submit" disabled={submitting || customersLoading || storesLoading || devicesLoading}>
              {submitting ? "创建中..." : "创建工单"}
            </button>
            <button type="button" onClick={resetForm} disabled={submitting}>清空表单</button>
          </div>
        </form>
        {error ? <p role="alert" className="form-error">{error}</p> : null}
      </section>
    </div>
  );
}

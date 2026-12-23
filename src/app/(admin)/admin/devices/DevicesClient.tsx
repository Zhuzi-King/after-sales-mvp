"use client";

import { useRef, useState } from "react";

type ArchiveStatus = "ACTIVE" | "DISABLED";
type DeviceStatus = "ACTIVE" | "RETIRED";

export type DeviceRow = {
  id: string;
  storeId: string;
  store: {
    id: string;
    storeCode: string;
    name: string;
    address: string;
    status: ArchiveStatus;
    customer: {
      id: string;
      customerCode: string;
      name: string;
      status: ArchiveStatus;
    };
  };
  deviceCode: string;
  serialNo: string;
  brand: string | null;
  productSeries: string;
  model: string | null;
  installedAt: string | null;
  warrantyStart: string | null;
  warrantyEnd: string | null;
  status: DeviceStatus;
};

export type CustomerOption = {
  id: string;
  customerCode: string;
  name: string;
  contactName: string | null;
  contactPhone: string | null;
  status: ArchiveStatus;
};

type StoreOption = {
  id: string;
  customerId: string;
  storeCode: string;
  name: string;
  address: string;
  contactName: string | null;
  contactPhone: string | null;
  status?: ArchiveStatus;
};

type DeviceListData = {
  devices: DeviceRow[];
  total: number;
  page: number;
  pageSize: number;
};

type DeviceFilter = {
  query: string;
  customerId: string;
  storeId: string;
  status: string;
};

const PAGE_SIZE = 20;

async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json() as { error?: { message?: string } };
  if (!response.ok) throw new Error(data.error?.message ?? "操作失败");
  return data as T;
}

function deviceStatusLabel(status: DeviceStatus) {
  return status === "ACTIVE" ? "启用" : "停用";
}

function deviceParams(page: number, filter: DeviceFilter) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (filter.query.trim()) params.set("query", filter.query.trim());
  if (filter.customerId) params.set("customerId", filter.customerId);
  if (filter.storeId) params.set("storeId", filter.storeId);
  if (filter.status) params.set("status", filter.status);
  return params;
}

function customerOptionLabel(customer: CustomerOption) {
  return `${customer.name}（${customer.customerCode}${customer.status === "DISABLED" ? "，已停用" : ""}）`;
}

function storeOptionLabel(store: StoreOption) {
  return `${store.name}（${store.storeCode}${store.status === "DISABLED" ? "，已停用" : ""}）`;
}

function warrantyLabel(device: DeviceRow) {
  if (!device.warrantyStart && !device.warrantyEnd) return "—";
  return `${device.warrantyStart ?? "未填写"} 至 ${device.warrantyEnd ?? "未填写"}`;
}

function brandModelLabel(device: DeviceRow) {
  const parts = [device.brand, device.model].filter(Boolean);
  return parts.length > 0 ? parts.join(" / ") : "—";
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

export function DevicesClient({
  initialDevices,
  initialCustomerOptions,
}: {
  initialDevices: DeviceListData;
  initialCustomerOptions: CustomerOption[];
}) {
  const [deviceList, setDeviceList] = useState(initialDevices);
  const [filterInput, setFilterInput] = useState<DeviceFilter>({ query: "", customerId: "", storeId: "", status: "" });
  const [deviceFilter, setDeviceFilter] = useState<DeviceFilter>({ query: "", customerId: "", storeId: "", status: "" });
  const [deviceLoading, setDeviceLoading] = useState(false);
  const [deviceSaving, setDeviceSaving] = useState(false);
  const [deviceError, setDeviceError] = useState("");
  const [deviceNotice, setDeviceNotice] = useState("");
  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null);
  const [deviceFormVersion, setDeviceFormVersion] = useState(0);

  const [customerOptions] = useState(initialCustomerOptions);
  const [filterStoreOptions, setFilterStoreOptions] = useState<StoreOption[]>([]);
  const [filterStoresLoading, setFilterStoresLoading] = useState(false);
  const [filterStoresError, setFilterStoresError] = useState("");

  const [formCustomerId, setFormCustomerId] = useState("");
  const [formStoreId, setFormStoreId] = useState("");
  const [formStoreOptions, setFormStoreOptions] = useState<StoreOption[]>([]);
  const [formStoresLoading, setFormStoresLoading] = useState(false);
  const [formStoresError, setFormStoresError] = useState("");
  const formStoreRequest = useRef(0);
  const filterStoreRequest = useRef(0);

  const editingDevice = deviceList.devices.find((device) => device.id === editingDeviceId) ?? null;
  const editingStoreOption: StoreOption | null = editingDevice
    ? {
        id: editingDevice.store.id,
        customerId: editingDevice.store.customer.id,
        storeCode: editingDevice.store.storeCode,
        name: editingDevice.store.name,
        address: editingDevice.store.address,
        contactName: null,
        contactPhone: null,
        status: editingDevice.store.status,
      }
    : null;
  const formStoreSelectOptions = editingStoreOption
    && formCustomerId === editingStoreOption.customerId
    && !formStoreOptions.some((option) => option.id === editingStoreOption.id)
    ? [editingStoreOption, ...formStoreOptions]
    : formStoreOptions;

  async function loadDevices(page: number, filter: DeviceFilter) {
    setDeviceLoading(true);
    setDeviceError("");
    try {
      const data = await apiRequest<DeviceListData>(`/api/v1/devices?${deviceParams(page, filter)}`);
      setDeviceList(data);
    } catch (error) {
      setDeviceError(error instanceof Error ? error.message : "加载设备列表失败");
    } finally {
      setDeviceLoading(false);
    }
  }

  async function loadFilterStores(customerId: string) {
    const requestId = ++filterStoreRequest.current;
    setFilterStoresError("");
    if (!customerId) {
      setFilterStoreOptions([]);
      setFilterStoresLoading(false);
      return;
    }
    setFilterStoresLoading(true);
    try {
      const data = await apiRequest<{ stores: StoreOption[] }>(
        `/api/v1/stores/options?customerId=${encodeURIComponent(customerId)}&includeDisabled=true&limit=200`,
      );
      if (requestId !== filterStoreRequest.current) return;
      setFilterStoreOptions(data.stores);
    } catch (error) {
      if (requestId !== filterStoreRequest.current) return;
      setFilterStoreOptions([]);
      setFilterStoresError(error instanceof Error ? error.message : "加载门店选项失败");
    } finally {
      if (requestId === filterStoreRequest.current) setFilterStoresLoading(false);
    }
  }

  async function loadFormStores(customerId: string) {
    const requestId = ++formStoreRequest.current;
    setFormStoresError("");
    if (!customerId) {
      setFormStoreOptions([]);
      setFormStoresLoading(false);
      return;
    }
    setFormStoresLoading(true);
    try {
      const data = await apiRequest<{ stores: StoreOption[] }>(
        `/api/v1/stores/options?customerId=${encodeURIComponent(customerId)}&includeDisabled=true&limit=200`,
      );
      if (requestId !== formStoreRequest.current) return;
      setFormStoreOptions(data.stores);
    } catch (error) {
      if (requestId !== formStoreRequest.current) return;
      setFormStoreOptions([]);
      setFormStoresError(error instanceof Error ? error.message : "加载门店选项失败");
    } finally {
      if (requestId === formStoreRequest.current) setFormStoresLoading(false);
    }
  }

  function resetForm() {
    formStoreRequest.current += 1;
    setEditingDeviceId(null);
    setDeviceFormVersion((value) => value + 1);
    setFormCustomerId("");
    setFormStoreId("");
    setFormStoreOptions([]);
    setFormStoresLoading(false);
    setFormStoresError("");
  }

  function startEdit(device: DeviceRow) {
    setDeviceError("");
    setDeviceNotice("");
    setEditingDeviceId(device.id);
    setDeviceFormVersion((value) => value + 1);
    setFormCustomerId(device.store.customer.id);
    setFormStoreId(device.storeId);
    setFormStoreOptions([
      {
        id: device.store.id,
        customerId: device.store.customer.id,
        storeCode: device.store.storeCode,
        name: device.store.name,
        address: device.store.address,
        contactName: null,
        contactPhone: null,
        status: device.store.status,
      },
    ]);
    void loadFormStores(device.store.customer.id);
  }

  function handleFormCustomerChange(customerId: string) {
    setFormCustomerId(customerId);
    setFormStoreId("");
    setDeviceError("");
    void loadFormStores(customerId);
  }

  function handleFilterCustomerChange(customerId: string) {
    setFilterInput((current) => ({ ...current, customerId, storeId: "" }));
    setFilterStoresError("");
    void loadFilterStores(customerId);
  }

  async function searchDevices(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filter: DeviceFilter = {
      query: filterInput.query.trim(),
      customerId: filterInput.customerId,
      storeId: filterInput.storeId,
      status: filterInput.status,
    };
    setDeviceFilter(filter);
    resetForm();
    await loadDevices(1, filter);
  }

  async function submitDevice(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setDeviceError("");
    setDeviceNotice("");
    if (!formCustomerId) {
      setDeviceError("请选择所属客户");
      return;
    }
    if (!formStoreId) {
      setDeviceError("请选择所属门店");
      return;
    }
    setDeviceSaving(true);
    const form = new FormData(event.currentTarget);
    const payload: Record<string, string | null> = {
      storeId: formStoreId,
      deviceCode: String(form.get("deviceCode") ?? ""),
      serialNo: String(form.get("serialNo") ?? ""),
      brand: String(form.get("brand") ?? ""),
      productSeries: String(form.get("productSeries") ?? ""),
      model: String(form.get("model") ?? ""),
      installedAt: String(form.get("installedAt") ?? ""),
      warrantyStart: String(form.get("warrantyStart") ?? ""),
      warrantyEnd: String(form.get("warrantyEnd") ?? ""),
    };
    if (editingDeviceId) payload.status = String(form.get("status") ?? "ACTIVE");
    try {
      await apiRequest(editingDeviceId ? `/api/v1/devices/${editingDeviceId}` : "/api/v1/devices", {
        method: editingDeviceId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const wasEditing = Boolean(editingDeviceId);
      const currentPage = deviceList.page;
      const currentFilter = deviceFilter;
      resetForm();
      setDeviceNotice(wasEditing ? "设备已更新" : "设备已创建");
      if (!wasEditing) {
        const emptyFilter: DeviceFilter = { query: "", customerId: "", storeId: "", status: "" };
        filterStoreRequest.current += 1;
        setFilterInput(emptyFilter);
        setDeviceFilter(emptyFilter);
        setFilterStoreOptions([]);
        setFilterStoresLoading(false);
        await loadDevices(1, emptyFilter);
      } else {
        await loadDevices(currentPage, currentFilter);
      }
    } catch (error) {
      setDeviceError(error instanceof Error ? error.message : "操作失败");
    } finally {
      setDeviceSaving(false);
    }
  }

  return (
    <div className="archive-management">
      <section className="archive-section" aria-labelledby="devices-title">
        <div className="archive-section-heading">
          <div>
            <h2 id="devices-title">设备列表</h2>
            <p>SN 会去除首尾空格并转为大写后保存；数据库唯一约束与规范化校验共同防止重复 SN。</p>
          </div>
        </div>

        <div className="user-form-card">
          <h2>{editingDevice ? `编辑设备 ${editingDevice.serialNo}` : "新增设备"}</h2>
          <form
            key={`device-${editingDeviceId ?? "new"}-${deviceFormVersion}`}
            className="user-form"
            onSubmit={submitDevice}
          >
            <label>所属客户
              <select
                name="customerId"
                required
                value={formCustomerId}
                onChange={(event) => handleFormCustomerChange(event.target.value)}
              >
                <option value="" disabled>请选择客户</option>
                {customerOptions.map((customer) => (
                  <option key={customer.id} value={customer.id}>{customerOptionLabel(customer)}</option>
                ))}
              </select>
            </label>
            <label>所属门店
              <select
                name="storeId"
                required
                value={formStoreId}
                onChange={(event) => setFormStoreId(event.target.value)}
                disabled={!formCustomerId || formStoresLoading}
              >
                <option value="" disabled>
                  {!formCustomerId
                    ? "请先选择客户"
                    : formStoresLoading
                      ? "加载门店中…"
                      : formStoreSelectOptions.length === 0
                        ? "该客户暂无门店"
                        : "请选择门店"}
                </option>
                {formStoreSelectOptions.map((store) => (
                  <option key={store.id} value={store.id}>{storeOptionLabel(store)}</option>
                ))}
              </select>
            </label>
            <label>设备编号
              <input
                name="deviceCode"
                required
                maxLength={32}
                pattern="[A-Za-z0-9][A-Za-z0-9._-]*"
                placeholder="例如 DEV-001"
                defaultValue={editingDevice?.deviceCode ?? ""}
              />
            </label>
            <label>设备 SN
              <input
                name="serialNo"
                required
                maxLength={100}
                placeholder="忽略首尾空格和大小写后唯一"
                defaultValue={editingDevice?.serialNo ?? ""}
              />
            </label>
            <label>产品系列
              <input name="productSeries" required maxLength={100} placeholder="例如 自助收银 X 系列" defaultValue={editingDevice?.productSeries ?? ""} />
            </label>
            <label>品牌
              <input name="brand" maxLength={100} defaultValue={editingDevice?.brand ?? ""} />
            </label>
            <label>型号
              <input name="model" maxLength={100} defaultValue={editingDevice?.model ?? ""} />
            </label>
            <label>安装日期
              <input name="installedAt" type="date" defaultValue={editingDevice?.installedAt ?? ""} />
            </label>
            <label>保修开始日期
              <input name="warrantyStart" type="date" defaultValue={editingDevice?.warrantyStart ?? ""} />
            </label>
            <label>保修结束日期
              <input name="warrantyEnd" type="date" defaultValue={editingDevice?.warrantyEnd ?? ""} />
            </label>
            {editingDevice && (
              <label>状态
                <select name="status" defaultValue={editingDevice.status}>
                  <option value="ACTIVE">启用</option>
                  <option value="RETIRED">停用</option>
                </select>
              </label>
            )}
            <div className="form-actions">
              <button type="submit" disabled={deviceSaving || formStoresLoading}>
                {editingDevice ? "保存修改" : "创建设备"}
              </button>
              {editingDevice && <button type="button" onClick={resetForm}>取消编辑</button>}
            </div>
          </form>
          {formStoresError && <p role="alert" className="form-error">{formStoresError}</p>}
          {deviceError && <p role="alert" className="form-error">{deviceError}</p>}
          {deviceNotice && <p role="status" className="form-notice">{deviceNotice}</p>}
        </div>

        <form className="filter-bar" onSubmit={searchDevices}>
          <label>搜索设备
            <input
              value={filterInput.query}
              onChange={(event) => setFilterInput({ ...filterInput, query: event.target.value })}
              placeholder="设备编号、SN、产品系列、型号、门店或客户"
              maxLength={100}
            />
          </label>
          <label>所属客户
            <select value={filterInput.customerId} onChange={(event) => handleFilterCustomerChange(event.target.value)}>
              <option value="">全部客户</option>
              {customerOptions.map((customer) => (
                <option key={customer.id} value={customer.id}>{customerOptionLabel(customer)}</option>
              ))}
            </select>
          </label>
          <label>所属门店
            <select
              value={filterInput.storeId}
              onChange={(event) => setFilterInput({ ...filterInput, storeId: event.target.value })}
              disabled={!filterInput.customerId || filterStoresLoading}
            >
              <option value="">{!filterInput.customerId ? "先选择客户" : filterStoresLoading ? "加载门店中…" : "全部门店"}</option>
              {filterStoreOptions.map((store) => (
                <option key={store.id} value={store.id}>{storeOptionLabel(store)}</option>
              ))}
            </select>
          </label>
          <label>状态
            <select value={filterInput.status} onChange={(event) => setFilterInput({ ...filterInput, status: event.target.value })}>
              <option value="">全部</option>
              <option value="ACTIVE">启用</option>
              <option value="RETIRED">停用</option>
            </select>
          </label>
          <button type="submit" disabled={deviceLoading}>查询</button>
        </form>
        {filterStoresError && <p role="alert" className="form-error">{filterStoresError}</p>}

        <div className="table-scroll">
          <table className="user-table device-table">
            <thead>
              <tr>
                <th>设备编号</th>
                <th>设备 SN</th>
                <th>产品系列</th>
                <th>品牌 / 型号</th>
                <th>所属门店</th>
                <th>安装日期</th>
                <th>保修期</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {deviceList.devices.map((device) => (
                <tr key={device.id} data-testid={`device-${device.deviceCode}`}>
                  <td>{device.deviceCode}</td>
                  <td>{device.serialNo}</td>
                  <td>{device.productSeries}</td>
                  <td>{brandModelLabel(device)}</td>
                  <td>
                    {device.store.name}（{device.store.storeCode}）
                    <span className="cell-subtext">
                      客户：{device.store.customer.name}（{device.store.customer.customerCode}）
                    </span>
                    {device.store.status === "DISABLED" && (
                      <span className="status-tag status-disabled customer-disabled-tag">门店已停用</span>
                    )}
                    {device.store.customer.status === "DISABLED" && (
                      <span className="status-tag status-disabled customer-disabled-tag">客户已停用</span>
                    )}
                  </td>
                  <td>{device.installedAt ?? "—"}</td>
                  <td>{warrantyLabel(device)}</td>
                  <td>
                    <span className={`status-tag status-${device.status.toLowerCase()}`}>
                      {deviceStatusLabel(device.status)}
                    </span>
                  </td>
                  <td className="row-actions">
                    <button type="button" disabled={deviceLoading || deviceSaving} onClick={() => startEdit(device)}>编辑</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {deviceList.devices.length === 0 && <p className="empty-state">{deviceLoading ? "加载中…" : "暂无设备"}</p>}
        </div>
        <Pagination
          page={deviceList.page}
          pageSize={deviceList.pageSize}
          total={deviceList.total}
          loading={deviceLoading}
          onPageChange={(page) => { void loadDevices(page, deviceFilter); }}
        />
      </section>
    </div>
  );
}

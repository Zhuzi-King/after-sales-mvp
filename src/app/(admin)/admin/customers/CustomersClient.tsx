"use client";

import { useState } from "react";

type ArchiveStatus = "ACTIVE" | "DISABLED";

export type CustomerRow = {
  id: string;
  customerCode: string;
  name: string;
  contactName: string | null;
  contactPhone: string | null;
  status: ArchiveStatus;
  notes: string | null;
};

export type StoreRow = {
  id: string;
  customerId: string;
  customer: {
    id: string;
    customerCode: string;
    name: string;
    status: ArchiveStatus;
  };
  storeCode: string;
  name: string;
  address: string;
  contactName: string | null;
  contactPhone: string | null;
  status: ArchiveStatus;
};

export type CustomerOption = {
  id: string;
  customerCode: string;
  name: string;
  contactName: string | null;
  contactPhone: string | null;
  status: ArchiveStatus;
};

type CustomerListData = {
  customers: CustomerRow[];
  total: number;
  page: number;
  pageSize: number;
};

type StoreListData = {
  stores: StoreRow[];
  total: number;
  page: number;
  pageSize: number;
};

type CustomerFilter = { query: string; status: string };
type StoreFilter = { query: string; customerId: string; status: string };

const PAGE_SIZE = 20;

async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, options);
  const data = await response.json() as { error?: { message?: string } };
  if (!response.ok) throw new Error(data.error?.message ?? "操作失败");
  return data as T;
}

function statusLabel(status: ArchiveStatus) {
  return status === "ACTIVE" ? "启用" : "停用";
}

function customerParams(page: number, filter: CustomerFilter) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (filter.query.trim()) params.set("query", filter.query.trim());
  if (filter.status) params.set("status", filter.status);
  return params;
}

function storeParams(page: number, filter: StoreFilter) {
  const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
  if (filter.query.trim()) params.set("query", filter.query.trim());
  if (filter.customerId) params.set("customerId", filter.customerId);
  if (filter.status) params.set("status", filter.status);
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

export function CustomersClient({
  initialCustomers,
  initialStores,
  initialCustomerOptions,
}: {
  initialCustomers: CustomerListData;
  initialStores: StoreListData;
  initialCustomerOptions: CustomerOption[];
}) {
  const [customerList, setCustomerList] = useState(initialCustomers);
  const [customerFilterInput, setCustomerFilterInput] = useState<CustomerFilter>({ query: "", status: "" });
  const [customerFilter, setCustomerFilter] = useState<CustomerFilter>({ query: "", status: "" });
  const [customerLoading, setCustomerLoading] = useState(false);
  const [customerSaving, setCustomerSaving] = useState(false);
  const [customerError, setCustomerError] = useState("");
  const [customerNotice, setCustomerNotice] = useState("");
  const [editingCustomerId, setEditingCustomerId] = useState<string | null>(null);
  const [customerFormVersion, setCustomerFormVersion] = useState(0);
  const [customerOptions, setCustomerOptions] = useState(initialCustomerOptions);

  const [storeList, setStoreList] = useState(initialStores);
  const [storeFilterInput, setStoreFilterInput] = useState<StoreFilter>({ query: "", customerId: "", status: "" });
  const [storeFilter, setStoreFilter] = useState<StoreFilter>({ query: "", customerId: "", status: "" });
  const [storeLoading, setStoreLoading] = useState(false);
  const [storeSaving, setStoreSaving] = useState(false);
  const [storeError, setStoreError] = useState("");
  const [storeNotice, setStoreNotice] = useState("");
  const [editingStoreId, setEditingStoreId] = useState<string | null>(null);
  const [storeFormVersion, setStoreFormVersion] = useState(0);

  const editingCustomer = customerList.customers.find((customer) => customer.id === editingCustomerId) ?? null;
  const editingStore = storeList.stores.find((store) => store.id === editingStoreId) ?? null;
  const storeFormCustomerOptions = editingStore && !customerOptions.some((option) => option.id === editingStore.customerId)
    ? [...customerOptions, editingStore.customer]
    : customerOptions;

  async function loadCustomers(page: number, filter: CustomerFilter) {
    setCustomerLoading(true);
    setCustomerError("");
    try {
      const data = await apiRequest<CustomerListData>(`/api/v1/customers?${customerParams(page, filter)}`);
      setCustomerList(data);
    } catch (error) {
      setCustomerError(error instanceof Error ? error.message : "加载客户列表失败");
    } finally {
      setCustomerLoading(false);
    }
  }

  async function refreshCustomerOptions() {
    try {
      const data = await apiRequest<{ customers: CustomerOption[] }>("/api/v1/customers/options?includeDisabled=true&limit=200");
      setCustomerOptions(data.customers);
    } catch (error) {
      setCustomerError(error instanceof Error ? error.message : "加载客户选项失败");
    }
  }

  async function searchCustomers(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filter = { query: customerFilterInput.query.trim(), status: customerFilterInput.status };
    setCustomerFilter(filter);
    setEditingCustomerId(null);
    await loadCustomers(1, filter);
  }

  async function submitCustomer(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCustomerSaving(true);
    setCustomerError("");
    setCustomerNotice("");
    const form = new FormData(event.currentTarget);
    const payload: Record<string, string | null> = {
      customerCode: String(form.get("customerCode") ?? ""),
      name: String(form.get("name") ?? ""),
      contactName: String(form.get("contactName") ?? ""),
      contactPhone: String(form.get("contactPhone") ?? ""),
      notes: String(form.get("notes") ?? ""),
    };
    if (editingCustomerId) payload.status = String(form.get("status") ?? "ACTIVE");
    try {
      await apiRequest(editingCustomerId ? `/api/v1/customers/${editingCustomerId}` : "/api/v1/customers", {
        method: editingCustomerId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const wasEditing = Boolean(editingCustomerId);
      setEditingCustomerId(null);
      setCustomerFormVersion((value) => value + 1);
      setCustomerNotice(wasEditing ? "客户已更新" : "客户已创建");
      if (!wasEditing) {
        const emptyFilter = { query: "", status: "" };
        setCustomerFilterInput(emptyFilter);
        setCustomerFilter(emptyFilter);
        await Promise.all([loadCustomers(1, emptyFilter), refreshCustomerOptions()]);
      } else {
        await Promise.all([loadCustomers(customerList.page, customerFilter), refreshCustomerOptions()]);
      }
    } catch (error) {
      setCustomerError(error instanceof Error ? error.message : "操作失败");
    } finally {
      setCustomerSaving(false);
    }
  }

  async function loadStores(page: number, filter: StoreFilter) {
    setStoreLoading(true);
    setStoreError("");
    try {
      const data = await apiRequest<StoreListData>(`/api/v1/stores?${storeParams(page, filter)}`);
      setStoreList(data);
    } catch (error) {
      setStoreError(error instanceof Error ? error.message : "加载门店列表失败");
    } finally {
      setStoreLoading(false);
    }
  }

  async function searchStores(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const filter = {
      query: storeFilterInput.query.trim(),
      customerId: storeFilterInput.customerId,
      status: storeFilterInput.status,
    };
    setStoreFilter(filter);
    setEditingStoreId(null);
    await loadStores(1, filter);
  }

  async function submitStore(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setStoreSaving(true);
    setStoreError("");
    setStoreNotice("");
    const form = new FormData(event.currentTarget);
    const payload: Record<string, string | null> = {
      customerId: String(form.get("customerId") ?? ""),
      storeCode: String(form.get("storeCode") ?? ""),
      name: String(form.get("name") ?? ""),
      address: String(form.get("address") ?? ""),
      contactName: String(form.get("contactName") ?? ""),
      contactPhone: String(form.get("contactPhone") ?? ""),
    };
    if (editingStoreId) payload.status = String(form.get("status") ?? "ACTIVE");
    try {
      await apiRequest(editingStoreId ? `/api/v1/stores/${editingStoreId}` : "/api/v1/stores", {
        method: editingStoreId ? "PATCH" : "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const wasEditing = Boolean(editingStoreId);
      setEditingStoreId(null);
      setStoreFormVersion((value) => value + 1);
      setStoreNotice(wasEditing ? "门店已更新" : "门店已创建");
      if (!wasEditing) {
        const emptyFilter = { query: "", customerId: "", status: "" };
        setStoreFilterInput(emptyFilter);
        setStoreFilter(emptyFilter);
        await loadStores(1, emptyFilter);
      } else {
        await loadStores(storeList.page, storeFilter);
      }
    } catch (error) {
      setStoreError(error instanceof Error ? error.message : "操作失败");
    } finally {
      setStoreSaving(false);
    }
  }

  return (
    <div className="archive-management">
      <section className="archive-section" aria-labelledby="customers-title">
        <div className="archive-section-heading">
          <div>
            <h2 id="customers-title">客户档案</h2>
            <p>仅维护基础资料与启停用状态，不包含客户运营扩展详情。</p>
          </div>
        </div>
        <div className="user-form-card">
          <h2>{editingCustomer ? `编辑客户 ${editingCustomer.name}` : "新增客户"}</h2>
          <form key={`customer-${editingCustomerId ?? "new"}-${customerFormVersion}`} className="user-form" onSubmit={submitCustomer}>
            <label>客户编号<input name="customerCode" required maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._-]*" placeholder="例如 CUST-001" defaultValue={editingCustomer?.customerCode ?? ""} /></label>
            <label>客户名称<input name="name" required maxLength={100} defaultValue={editingCustomer?.name ?? ""} /></label>
            <label>联系人<input name="contactName" maxLength={50} defaultValue={editingCustomer?.contactName ?? ""} /></label>
            <label>联系电话<input name="contactPhone" maxLength={32} defaultValue={editingCustomer?.contactPhone ?? ""} /></label>
            {editingCustomer && <label>状态<select name="status" defaultValue={editingCustomer.status}><option value="ACTIVE">启用</option><option value="DISABLED">停用</option></select></label>}
            <label className="form-field-wide">备注<textarea name="notes" rows={2} maxLength={500} defaultValue={editingCustomer?.notes ?? ""} /></label>
            <div className="form-actions">
              <button type="submit" disabled={customerSaving}>{editingCustomer ? "保存修改" : "创建客户"}</button>
              {editingCustomer && <button type="button" onClick={() => setEditingCustomerId(null)}>取消编辑</button>}
            </div>
          </form>
          {customerError && <p role="alert" className="form-error">{customerError}</p>}
          {customerNotice && <p role="status" className="form-notice">{customerNotice}</p>}
        </div>
        <form className="filter-bar" onSubmit={searchCustomers}>
          <label>搜索客户<input value={customerFilterInput.query} onChange={(event) => setCustomerFilterInput({ ...customerFilterInput, query: event.target.value })} placeholder="客户编号、名称、联系人、电话" maxLength={100} /></label>
          <label>状态<select value={customerFilterInput.status} onChange={(event) => setCustomerFilterInput({ ...customerFilterInput, status: event.target.value })}><option value="">全部</option><option value="ACTIVE">启用</option><option value="DISABLED">停用</option></select></label>
          <button type="submit" disabled={customerLoading}>查询</button>
        </form>
        <div className="table-scroll">
          <table className="user-table">
            <thead><tr><th>客户编号</th><th>客户名称</th><th>联系人</th><th>联系电话</th><th>状态</th><th>备注</th><th>操作</th></tr></thead>
            <tbody>
              {customerList.customers.map((customer) => (
                <tr key={customer.id} data-testid={`customer-${customer.customerCode}`}>
                  <td>{customer.customerCode}</td>
                  <td>{customer.name}</td>
                  <td>{customer.contactName ?? "—"}</td>
                  <td>{customer.contactPhone ?? "—"}</td>
                  <td><span className={`status-tag status-${customer.status.toLowerCase()}`}>{statusLabel(customer.status)}</span></td>
                  <td>{customer.notes ?? "—"}</td>
                  <td className="row-actions"><button type="button" disabled={customerLoading || customerSaving} onClick={() => setEditingCustomerId(customer.id)}>编辑</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {customerList.customers.length === 0 && <p className="empty-state">{customerLoading ? "加载中…" : "暂无客户"}</p>}
        </div>
        <Pagination
          page={customerList.page}
          pageSize={customerList.pageSize}
          total={customerList.total}
          loading={customerLoading}
          onPageChange={(page) => { void loadCustomers(page, customerFilter); }}
        />
      </section>

      <section className="archive-section" aria-labelledby="stores-title">
        <div className="archive-section-heading">
          <div>
            <h2 id="stores-title">门店档案</h2>
            <p>每家门店必须属于一个客户；建单时只可选择启用客户名下的启用门店。</p>
          </div>
        </div>
        <div className="user-form-card">
          <h2>{editingStore ? `编辑门店 ${editingStore.name}` : "新增门店"}</h2>
          <form key={`store-${editingStoreId ?? "new"}-${storeFormVersion}`} className="user-form" onSubmit={submitStore}>
            <label>所属客户
              <select name="customerId" required defaultValue={editingStore?.customerId ?? ""} disabled={storeFormCustomerOptions.length === 0}>
                <option value="" disabled>{storeFormCustomerOptions.length === 0 ? "请先新增客户" : "请选择客户"}</option>
                {storeFormCustomerOptions.map((customer) => (
                  <option key={customer.id} value={customer.id}>
                    {customer.name}（{customer.customerCode}{customer.status === "DISABLED" ? "，已停用" : ""}）
                  </option>
                ))}
              </select>
            </label>
            <label>门店编号<input name="storeCode" required maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._-]*" placeholder="例如 STORE-001" defaultValue={editingStore?.storeCode ?? ""} /></label>
            <label>门店名称<input name="name" required maxLength={100} defaultValue={editingStore?.name ?? ""} /></label>
            <label className="form-field-wide">服务地址<input name="address" required maxLength={200} defaultValue={editingStore?.address ?? ""} /></label>
            <label>联系人<input name="contactName" maxLength={50} defaultValue={editingStore?.contactName ?? ""} /></label>
            <label>联系电话<input name="contactPhone" maxLength={32} defaultValue={editingStore?.contactPhone ?? ""} /></label>
            {editingStore && <label>状态<select name="status" defaultValue={editingStore.status}><option value="ACTIVE">启用</option><option value="DISABLED">停用</option></select></label>}
            <div className="form-actions">
              <button type="submit" disabled={storeSaving || (!editingStore && storeFormCustomerOptions.length === 0)}>{editingStore ? "保存修改" : "创建门店"}</button>
              {editingStore && <button type="button" onClick={() => setEditingStoreId(null)}>取消编辑</button>}
            </div>
          </form>
          {storeError && <p role="alert" className="form-error">{storeError}</p>}
          {storeNotice && <p role="status" className="form-notice">{storeNotice}</p>}
        </div>
        <form className="filter-bar" onSubmit={searchStores}>
          <label>搜索门店<input value={storeFilterInput.query} onChange={(event) => setStoreFilterInput({ ...storeFilterInput, query: event.target.value })} placeholder="门店编号、名称、地址、联系人、电话" maxLength={100} /></label>
          <label>所属客户
            <select value={storeFilterInput.customerId} onChange={(event) => setStoreFilterInput({ ...storeFilterInput, customerId: event.target.value })}>
              <option value="">全部客户</option>
              {customerOptions.map((customer) => <option key={customer.id} value={customer.id}>{customer.name}（{customer.customerCode}）</option>)}
            </select>
          </label>
          <label>状态<select value={storeFilterInput.status} onChange={(event) => setStoreFilterInput({ ...storeFilterInput, status: event.target.value })}><option value="">全部</option><option value="ACTIVE">启用</option><option value="DISABLED">停用</option></select></label>
          <button type="submit" disabled={storeLoading}>查询</button>
        </form>
        <div className="table-scroll">
          <table className="user-table">
            <thead><tr><th>门店编号</th><th>门店名称</th><th>所属客户</th><th>服务地址</th><th>联系人</th><th>联系电话</th><th>状态</th><th>操作</th></tr></thead>
            <tbody>
              {storeList.stores.map((store) => (
                <tr key={store.id} data-testid={`store-${store.storeCode}`}>
                  <td>{store.storeCode}</td>
                  <td>{store.name}</td>
                  <td>{store.customer.name}（{store.customer.customerCode}）{store.customer.status === "DISABLED" && <span className="status-tag status-disabled customer-disabled-tag">客户已停用</span>}</td>
                  <td>{store.address}</td>
                  <td>{store.contactName ?? "—"}</td>
                  <td>{store.contactPhone ?? "—"}</td>
                  <td><span className={`status-tag status-${store.status.toLowerCase()}`}>{statusLabel(store.status)}</span></td>
                  <td className="row-actions"><button type="button" disabled={storeLoading || storeSaving} onClick={() => setEditingStoreId(store.id)}>编辑</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {storeList.stores.length === 0 && <p className="empty-state">{storeLoading ? "加载中…" : "暂无门店"}</p>}
        </div>
        <Pagination
          page={storeList.page}
          pageSize={storeList.pageSize}
          total={storeList.total}
          loading={storeLoading}
          onPageChange={(page) => { void loadStores(page, storeFilter); }}
        />
      </section>
    </div>
  );
}

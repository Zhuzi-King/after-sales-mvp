"use client";

import { DuplicateHintNotice } from "@/components/DuplicateHintNotice";
import { createClientUuid } from "@/lib/client-uuid";
import Link from "next/link";
import { useRef, useState, type FormEvent } from "react";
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
import type { DeviceSnLookupSummary } from "@/modules/devices/sn-lookup";
import type { TechnicianWorkOrderSummary } from "@/modules/work-orders/technician-create";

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

export function TechnicianCreateClient() {
  const [orderType, setOrderType] = useState<ManualWorkOrderTypeCode>("REPAIR");
  const [serialNo, setSerialNo] = useState("");
  const [matchedDevice, setMatchedDevice] = useState<DeviceSnLookupSummary | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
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
  const [createdOrder, setCreatedOrder] = useState<TechnicianWorkOrderSummary | null>(null);
  const idempotencyKeyRef = useRef<string | null>(null);

  function getIdempotencyKey() {
    if (!idempotencyKeyRef.current) idempotencyKeyRef.current = createClientUuid();
    return idempotencyKeyRef.current;
  }

  const taskLabel = WORK_ORDER_TASK_LABELS[orderType];

  function handleSerialNoChange(nextSerialNo: string) {
    setSerialNo(nextSerialNo);
    if (matchedDevice && nextSerialNo.trim().toUpperCase() !== matchedDevice.serialNo) {
      setMatchedDevice(null);
    }
    setError("");
  }

  async function handleLookup() {
    const query = serialNo.trim();
    if (!query) {
      setMatchedDevice(null);
      setError("请先输入设备 SN");
      return;
    }
    setLookingUp(true);
    setError("");
    setNotice("");
    setCreatedOrder(null);
    try {
      const data = await apiRequest<{ device: DeviceSnLookupSummary }>(
        `/api/v1/devices/sn-lookup?serialNo=${encodeURIComponent(query)}`,
      );
      setMatchedDevice(data.device);
      setSerialNo(data.device.serialNo);
      setContactName(data.device.storeContactName ?? "");
      setContactPhone(data.device.storeContactPhone ?? "");
      setStoreNameInput(data.device.storeName);
      setServiceAddress(data.device.storeAddress);
    } catch (lookupError) {
      setMatchedDevice(null);
      setError(lookupError instanceof Error ? lookupError.message : "未找到启用的设备档案");
    } finally {
      setLookingUp(false);
    }
  }

  function handleTypeChange(nextType: ManualWorkOrderTypeCode) {
    setOrderType(nextType);
    if (nextType !== "REPAIR") setServiceType("");
    if (nextType === "INSPECTION") setFeeAmount("");
  }

  function resetForm() {
    idempotencyKeyRef.current = null;
    setSerialNo("");
    setMatchedDevice(null);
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
    if (!matchedDevice) {
      setError("请先按设备 SN 查询并匹配启用设备，未匹配时不能创建工单");
      return;
    }
    if (serialNo.trim().toUpperCase() !== matchedDevice.serialNo) {
      setError("设备 SN 已变更，请重新查询设备");
      return;
    }
    setSubmitting(true);
    setError("");
    setNotice("");
    setCreatedOrder(null);
    try {
      const response = await apiRequest<{ workOrder: TechnicianWorkOrderSummary }>("/api/v1/work-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: getIdempotencyKey(),
          orderType,
          serialNo: matchedDevice.serialNo,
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
      setNotice(`已创建${WORK_ORDER_TYPE_LABELS[response.workOrder.orderType]} ${response.workOrder.orderNo}，状态：待接单，已自动指派本人`);
      resetForm();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "创建工单失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="tech-create-stack">
      {notice ? <p role="status" className="form-notice">{notice}</p> : null}
      {createdOrder ? (
        <section className="tech-create-card tech-created-card" aria-label="已创建工单摘要" data-testid="tech-created-summary">
          <h2>已创建工单摘要</h2>
          <dl className="repair-kv">
            <div><dt>工单编号</dt><dd>{createdOrder.orderNo}</dd></div>
            <div><dt>工单类型</dt><dd>{WORK_ORDER_TYPE_LABELS[createdOrder.orderType]}</dd></div>
            <div><dt>当前状态</dt><dd>待接单</dd></div>
            <div><dt>创建方式</dt><dd>维修员自助建单</dd></div>
            <div><dt>负责人</dt><dd>本人（自动）</dd></div>
            <div><dt>派单人</dt><dd>本人（自动）</dd></div>
            <div><dt>设备 SN</dt><dd>{createdOrder.serialNoSnapshot}</dd></div>
            <div><dt>产品系列</dt><dd>{createdOrder.productSeries}</dd></div>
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
          <Link className="tech-back-link" href={`/m/work-orders/${createdOrder.id}`}>查看工单并处理</Link>
          <Link className="tech-back-link" href="/m">返回我的工作台</Link>
        </section>
      ) : null}

      <section className="tech-create-card" aria-labelledby="tech-create-title">
        <h2 id="tech-create-title">填写自助建单信息</h2>
        <p className="manual-form-note">
          先按设备 SN 查询启用设备摘要。SN 未匹配、设备或所属门店/客户停用时不能创建工单。维修工单必须选择服务类型和处理方式；巡检与安装不适用服务类型，处理方式默认现场处理，巡检不适用费用。创建后负责人、派单人均为本人（自动），状态为待接单。
        </p>
        <form className="user-form tech-create-form" onSubmit={handleSubmit} aria-label="移动自助建单表单">
          <label>工单类型
            <select
              value={orderType}
              onChange={(event) => handleTypeChange(event.target.value as ManualWorkOrderTypeCode)}
              disabled={submitting}
            >
              {WORK_ORDER_TYPES.map((type) => (
                <option key={type.code} value={type.code}>{type.label}</option>
              ))}
            </select>
          </label>
          <label>设备 SN
            <input
              value={serialNo}
              onChange={(event) => handleSerialNoChange(event.target.value)}
              placeholder="输入设备 SN 后点击查询设备"
              maxLength={100}
              autoCapitalize="characters"
              disabled={submitting}
              data-testid="tech-sn-input"
            />
          </label>
          <div className="tech-lookup-row">
            <button
              type="button"
              onClick={() => void handleLookup()}
              disabled={lookingUp || submitting || !serialNo.trim()}
              data-testid="tech-sn-lookup-button"
            >
              {lookingUp ? "查询中..." : matchedDevice ? "重新查询设备" : "查询设备"}
            </button>
          </div>
          {matchedDevice ? (
            <div className="manual-device-summary form-field-wide" data-testid="tech-device-summary">
              <strong>已匹配设备：{matchedDevice.serialNo}</strong>
              <span>客户：{matchedDevice.customerName} · 门店：{matchedDevice.storeName}</span>
              <span>地址：{matchedDevice.storeAddress}</span>
              <span>产品系列：{matchedDevice.productSeries} · 型号：{matchedDevice.model ?? "未填写"}</span>
            </div>
          ) : (
            <p className="manual-form-note form-field-wide" data-testid="tech-device-unmatched">
              尚未匹配启用设备；SN 未匹配时不能创建工单，也不会自动新建客户、门店或设备档案。
            </p>
          )}
          <label>联系人
            <input value={contactName} onChange={(event) => setContactName(event.target.value)} required maxLength={50} disabled={submitting} />
          </label>
          <label>联系电话
            <input value={contactPhone} onChange={(event) => setContactPhone(event.target.value)} required maxLength={32} disabled={submitting} />
          </label>
          <label>门店名称
            <input value={storeNameInput} onChange={(event) => setStoreNameInput(event.target.value)} required maxLength={200} disabled={submitting} />
          </label>
          <label>服务地址
            <input value={serviceAddress} onChange={(event) => setServiceAddress(event.target.value)} required maxLength={200} disabled={submitting} />
          </label>
          <label>期望上门时间
            <input type="datetime-local" value={expectedVisitAt} onChange={(event) => setExpectedVisitAt(event.target.value)} disabled={submitting} />
          </label>
          <label>优先级
            <select value={priority} onChange={(event) => setPriority(event.target.value as WorkOrderPriorityCode)} disabled={submitting}>
              {WORK_ORDER_PRIORITIES.map((item) => (
                <option key={item} value={item}>{WORK_ORDER_PRIORITY_LABELS[item]}</option>
              ))}
            </select>
          </label>
          {orderType === "REPAIR" ? (
            <label>服务类型
              <select value={serviceType} onChange={(event) => setServiceType(event.target.value)} required disabled={submitting}>
                <option value="" disabled>请选择服务类型</option>
                {SERVICE_TYPES.map((item) => (
                  <option key={item} value={item}>{SERVICE_TYPE_LABELS[item]}</option>
                ))}
              </select>
            </label>
          ) : null}
          <label>处理方式{orderType !== "REPAIR" ? "（默认现场处理）" : ""}
            <select value={handlingMethod} onChange={(event) => setHandlingMethod(event.target.value)} disabled={submitting}>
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
              <input
                value={feeAmount}
                onChange={(event) => setFeeAmount(event.target.value)}
                inputMode="decimal"
                placeholder="可空，例如 120.00；0 表示免费"
                disabled={submitting}
              />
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
              disabled={submitting}
            />
          </label>
          <div className="form-field-wide form-actions tech-create-actions">
            <button
              type="submit"
              disabled={submitting || lookingUp || !matchedDevice}
              data-testid="tech-create-submit"
            >
              {submitting ? "创建中..." : "创建并指派本人"}
            </button>
            <button type="button" onClick={resetForm} disabled={submitting}>清空表单</button>
          </div>
        </form>
        {error ? <p role="alert" className="form-error">{error}</p> : null}
      </section>
    </div>
  );
}

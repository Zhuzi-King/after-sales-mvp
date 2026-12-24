"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { WorkOrderStatus } from "@/modules/work-orders/constants";

type DispatchTechnicianOption = {
  id: string;
  name: string;
  username: string;
  workerType: "INTERNAL" | "OUTSOURCED" | null;
};

type DispatchOrderSummary = {
  id: string;
  orderNo: string;
  status: WorkOrderStatus;
  version: number;
  assigneeId: string | null;
  assigneeName: string | null;
};

function technicianOptionLabel(technician: DispatchTechnicianOption) {
  const workerType = technician.workerType === "OUTSOURCED" ? "外包" : "内部";
  return `${technician.name}（${technician.username}，${workerType}）`;
}

export function WorkOrderDispatchActions({
  order,
  technicians,
}: {
  order: DispatchOrderSummary;
  technicians: DispatchTechnicianOption[];
}) {
  const router = useRouter();
  const mode = order.status === "PENDING_DISPATCH"
    ? "dispatch"
    : (order.status === "PENDING_ACCEPT" || order.status === "PENDING_VISIT")
      ? "reassign"
      : null;
  const [technicianId, setTechnicianId] = useState("");
  const [reason, setReason] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  if (!mode) return null;

  const candidates = mode === "reassign"
    ? technicians.filter((technician) => technician.id !== order.assigneeId)
    : technicians;
  const isDispatch = mode === "dispatch";
  const selectedTechnician = candidates.find((technician) => technician.id === technicianId) ?? null;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedTechnician) {
      setError("请选择维修人员");
      return;
    }
    setPending(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/v1/work-orders/${order.id}/${mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: order.version,
          technicianId: selectedTechnician.id,
          reason: reason.trim() || null,
        }),
      });
      const payload = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(payload.error?.message ?? "操作失败");
      setNotice(isDispatch
        ? `已分派给 ${selectedTechnician.name}，工单进入待接单`
        : `已改派给 ${selectedTechnician.name}，新负责人需重新接单`);
      setTechnicianId("");
      setReason("");
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "操作失败，请稍后重试");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="repair-section" data-testid="dispatch-actions">
      <h3>{isDispatch ? "分派工单" : "改派工单"}</h3>
      <p className="manual-form-note">
        {isDispatch
          ? "仅启用中的维修人员可被分派。派单前系统会再次校验设备、客户、门店归属及工单必填资料；分派后工单进入待接单。"
          : `当前负责人：${order.assigneeName ?? "未填写"}。改派后工单回到待接单，由新负责人重新接单；原负责人保留只读查看。${
            order.status === "PENDING_VISIT" ? "待上门工单改派后需重新接单，原接单和到场记录不再作为新负责人的当前状态。" : ""
          }`}
      </p>
      {notice ? <p role="status" className="form-notice" data-testid="dispatch-notice">{notice}</p> : null}
      {error ? <p role="alert" className="form-error" data-testid="dispatch-error">{error}</p> : null}
      {candidates.length === 0 ? (
        <p className="repair-empty-hint">
          {isDispatch ? "暂无启用中的维修人员可分派" : "暂无其他启用中的维修人员可改派"}
        </p>
      ) : (
        <form className="dispatch-form" onSubmit={submit} aria-label={isDispatch ? "分派工单表单" : "改派工单表单"}>
          <label>维修人员
            <select
              value={technicianId}
              onChange={(event) => setTechnicianId(event.target.value)}
              disabled={pending}
              data-testid="dispatch-technician"
            >
              <option value="">请选择启用中的维修人员</option>
              {candidates.map((technician) => (
                <option key={technician.id} value={technician.id}>{technicianOptionLabel(technician)}</option>
              ))}
            </select>
          </label>
          <label>说明（选填）
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              maxLength={500}
              disabled={pending}
              placeholder={isDispatch ? "例如：按区域分派" : "例如：原负责人临时调整"}
              data-testid="dispatch-reason"
            />
          </label>
          <button type="submit" disabled={pending || !technicianId} data-testid="dispatch-submit">
            {pending ? "处理中…" : isDispatch ? "确认分派" : "确认改派"}
          </button>
        </form>
      )}
    </section>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import type { WorkOrderStatus } from "@/modules/work-orders/constants";
import type {
  WorkOrderDetailServiceRecord,
  WorkOrderDetailTypeCode,
} from "@/modules/work-orders/detail";
import {
  SERVICE_RESULTS,
  serviceRecordNotesLabel,
  serviceResultLabel,
  type ServiceResultCode,
} from "@/modules/work-orders/service-record";

type ServiceRecordPanelProps = {
  order: {
    id: string;
    orderType: WorkOrderDetailTypeCode;
    status: WorkOrderStatus;
    version: number;
    reviewNote: string | null;
  };
  serviceRecord: WorkOrderDetailServiceRecord | null;
  canEdit: boolean;
};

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

function readOnlyStatusHint(status: WorkOrderStatus, hasRecord: boolean) {
  if (status === "PENDING_REVIEW") return "服务记录已随提交验收锁定，等待客服验收。";
  if (status === "COMPLETED" || status === "CANCELLED") return "工单已结束，服务记录只读。";
  if (hasRecord) return "当前状态仅可查看服务记录，不能再编辑。";
  return "当前状态暂不可登记服务记录。";
}

export function ServiceRecordPanel({ order, serviceRecord, canEdit }: ServiceRecordPanelProps) {
  const router = useRouter();
  const [result, setResult] = useState<ServiceResultCode | "">(serviceRecord?.result ?? "");
  const [actualFault, setActualFault] = useState(serviceRecord?.actualFault ?? "");
  const [solution, setSolution] = useState(serviceRecord?.solution ?? "");
  const [notes, setNotes] = useState(serviceRecord?.notes ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isRepair = order.orderType === "REPAIR";
  const notesRequired = isRepair ? result === "NOT_COMPLETED" : true;
  const notesLabel = serviceRecordNotesLabel(order.orderType, result);
  const notesFieldLabel = isRepair && result !== "NOT_COMPLETED"
    ? `${notesLabel}（选填）`
    : `${notesLabel}（必填）`;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    if (!result) {
      setError("请选择服务结果");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/v1/work-orders/${order.id}/service-record`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          version: order.version,
          result,
          actualFault: isRepair ? actualFault : null,
          solution: isRepair ? solution : null,
          notes,
        }),
      });
      const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      if (!response.ok) {
        throw new Error(payload?.error?.message ?? "保存服务记录失败，请稍后重试");
      }
      setNotice("服务记录已保存");
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "保存服务记录失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="tech-create-card service-record-card" data-testid="mobile-service-record">
      <h2>服务记录</h2>
      {order.status === "IN_SERVICE" && order.reviewNote ? (
        <p className="tech-action-readonly" data-testid="service-reject-note">
          验收驳回原因：{order.reviewNote}
        </p>
      ) : null}
      {serviceRecord ? (
        <p className="service-record-meta">
          登记维修人员：{serviceRecord.technician ? `${serviceRecord.technician.name}（${serviceRecord.technician.username}）` : "未填写"}
          {" · "}
          开始时间：{formatDateTime(serviceRecord.startedAt)}
          {" · "}
          最后更新：{formatDateTime(serviceRecord.updatedAt)}
        </p>
      ) : null}
      {!canEdit ? (
        <>
          <p className="manual-form-note">{readOnlyStatusHint(order.status, Boolean(serviceRecord))}</p>
          {serviceRecord ? (
            <dl className="repair-kv mobile-kv">
              <div>
                <dt>服务结果</dt>
                <dd>{serviceResultLabel(order.orderType, serviceRecord.result)}</dd>
              </div>
              {isRepair ? (
                <>
                  <div className="repair-kv-wide"><dt>实际故障</dt><dd>{serviceRecord.actualFault || "未填写"}</dd></div>
                  <div className="repair-kv-wide"><dt>解决方案</dt><dd>{serviceRecord.solution || "未填写"}</dd></div>
                </>
              ) : null}
              <div className="repair-kv-wide">
                <dt>{serviceRecordNotesLabel(order.orderType, serviceRecord.result)}</dt>
                <dd>{serviceRecord.notes || "未填写"}</dd>
              </div>
            </dl>
          ) : null}
        </>
      ) : (
        <form
          className="user-form tech-create-form service-record-form"
          onSubmit={handleSubmit}
          aria-label="服务记录表单"
        >
          <p className="manual-form-note">
            {isRepair
              ? "维修工单必须填写实际故障与解决方案；服务未完成时必须填写原因和后续建议。服务中可继续修改，提交验收后锁定。"
              : order.orderType === "INSPECTION"
                ? "巡检工单填写巡检结果；服务未完成时必须填写原因和后续建议。服务中可继续修改，提交验收后锁定。"
                : "安装工单填写安装情况；服务未完成时必须填写原因和后续建议。服务中可继续修改，提交验收后锁定。"}
          </p>
          <label>服务结果（必填）
            <select
              value={result}
              onChange={(event) => setResult(event.target.value as ServiceResultCode | "")}
              disabled={submitting}
              data-testid="service-result"
            >
              <option value="">请选择服务结果</option>
              {SERVICE_RESULTS.map((code) => (
                <option key={code} value={code}>{serviceResultLabel(order.orderType, code)}</option>
              ))}
            </select>
          </label>
          {isRepair ? (
            <>
              <label>实际故障（必填）
                <textarea
                  value={actualFault}
                  onChange={(event) => setActualFault(event.target.value)}
                  rows={3}
                  maxLength={2000}
                  disabled={submitting}
                  data-testid="service-actual-fault"
                />
              </label>
              <label>解决方案（必填）
                <textarea
                  value={solution}
                  onChange={(event) => setSolution(event.target.value)}
                  rows={3}
                  maxLength={2000}
                  disabled={submitting}
                  data-testid="service-solution"
                />
              </label>
            </>
          ) : null}
          <label>{notesFieldLabel}
            <textarea
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={4}
              maxLength={2000}
              disabled={submitting}
              required={notesRequired}
              data-testid="service-notes"
            />
          </label>
          <div className="tech-create-actions">
            <button
              type="submit"
              className="primary-action"
              disabled={submitting}
              data-testid="service-save"
            >
              {submitting ? "保存中…" : "保存服务记录"}
            </button>
          </div>
          {notice ? <p role="status" className="form-notice" data-testid="service-notice">{notice}</p> : null}
          {error ? <p role="alert" className="form-error" data-testid="service-error">{error}</p> : null}
        </form>
      )}
    </section>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { WORK_ORDER_STATUS_LABELS, type WorkOrderStatus } from "@/modules/work-orders/constants";

type TechnicianActionPanelProps = {
  order: {
    id: string;
    status: WorkOrderStatus;
    version: number;
  };
  isCurrentAssignee: boolean;
  isFormerAssignee: boolean;
};

export function TechnicianActionPanel({
  order,
  isCurrentAssignee,
  isFormerAssignee,
}: TechnicianActionPanelProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const action = order.status === "PENDING_ACCEPT"
    ? { mode: "accept", label: "接单", success: "接单成功，状态已更新为待上门" }
    : order.status === "PENDING_VISIT"
      ? { mode: "start-service", label: "到场并开始服务", success: "已到场并开始服务，状态已更新为服务中" }
      : null;

  async function runAction() {
    if (!action || submitting) return;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const response = await fetch(`/api/v1/work-orders/${order.id}/${action.mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ version: order.version }),
      });
      const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      if (!response.ok) {
        throw new Error(payload?.error?.message ?? "操作失败，请稍后重试");
      }
      setNotice(action.success);
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "操作失败，请稍后重试");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="tech-create-card tech-action-card" aria-label="工单操作" data-testid="tech-action-panel">
      <h2>工单操作</h2>
      <p className="tech-action-status">当前状态：{WORK_ORDER_STATUS_LABELS[order.status]}</p>
      {isFormerAssignee ? (
        <p className="tech-action-readonly" data-testid="tech-readonly-notice">改派后你只能查看该工单，不能继续操作。</p>
      ) : null}
      {isCurrentAssignee && action ? (
        <>
          <p className="manual-form-note">
            {action.mode === "accept"
              ? "接单后工单进入待上门，并记录接单时间。"
              : "到达现场后开始服务，将记录到场时间并进入服务中。"}
          </p>
          <div className="tech-create-actions">
            <button
              type="button"
              className="primary-action"
              onClick={runAction}
              disabled={submitting}
              data-testid="tech-operation-button"
            >
              {submitting ? "处理中…" : action.label}
            </button>
          </div>
        </>
      ) : null}
      {isCurrentAssignee && !action ? (
        <p className="manual-form-note">
          {order.status === "COMPLETED" || order.status === "CANCELLED"
            ? "工单已结束，仅可查看。"
            : order.status === "PENDING_REVIEW"
              ? "已提交验收，等待客服或管理员验收；服务记录已锁定。"
              : order.status === "IN_SERVICE"
                ? "服务完成后请在服务记录区域保存记录并提交验收。"
                : "当前状态暂无需接单或到场操作。"}
        </p>
      ) : null}
      {notice ? <p role="status" className="form-notice" data-testid="tech-operation-notice">{notice}</p> : null}
      {error ? <p role="alert" className="form-error" data-testid="tech-operation-error">{error}</p> : null}
    </section>
  );
}

"use client";

import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import type { WorkOrderStatus } from "@/modules/work-orders/constants";

type ReviewOrderSummary = {
  id: string;
  status: WorkOrderStatus;
  version: number;
  reviewNote: string | null;
};

export function WorkOrderReviewActions({ order }: { order: ReviewOrderSummary }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [pendingAction, setPendingAction] = useState<"approve" | "reject" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [done, setDone] = useState(false);
  const pendingRef = useRef(false);

  if (order.status !== "PENDING_REVIEW") return null;

  async function submit(decision: "approve" | "reject") {
    if (pendingRef.current) return;
    const trimmed = note.trim();
    if (decision === "reject" && trimmed.length < 2) {
      setError("验收驳回必须填写原因，且至少 2 个字符");
      return;
    }
    if (trimmed.length > 500) {
      setError("验收备注或驳回原因不能超过 500 个字符");
      return;
    }
    pendingRef.current = true;
    setPendingAction(decision);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/v1/work-orders/${order.id}/${decision === "approve" ? "review-approve" : "review-reject"}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            decision === "approve"
              ? { version: order.version, note: trimmed || null }
              : { version: order.version, reason: trimmed },
          ),
        },
      );
      const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      if (!response.ok) throw new Error(payload?.error?.message ?? "操作失败，请稍后重试");
      setNotice(decision === "approve"
        ? "已验收通过，工单已完成并进入终态"
        : "已驳回，工单退回服务中，等待维修人员补充处理");
      setDone(true);
      setNote("");
      router.refresh();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "操作失败，请稍后重试");
    } finally {
      pendingRef.current = false;
      setPendingAction(null);
    }
  }

  return (
    <section className="repair-section review-actions" data-testid="review-actions">
      <h3>工单验收</h3>
      <p className="manual-form-note">
        验收通过后工单进入已完成（终态，不能重新打开）；验收驳回必须填写原因，工单退回服务中并保留服务记录和状态历史。
      </p>
      {order.reviewNote ? (
        <p className="manual-form-note" data-testid="review-last-note">最近一次验收备注：{order.reviewNote}</p>
      ) : null}
      {notice ? <p role="status" className="form-notice" data-testid="review-notice">{notice}</p> : null}
      {error ? <p role="alert" className="form-error" data-testid="review-error">{error}</p> : null}
      <div className="review-form">
        <label>验收备注 / 驳回原因
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            maxLength={500}
            disabled={pendingAction !== null || done}
            placeholder="验收通过可填写备注；验收驳回必须填写原因（至少 2 个字符）"
            data-testid="review-note"
          />
        </label>
        <div className="review-actions-buttons">
          <button
            type="button"
            className="primary-action"
            onClick={() => submit("approve")}
            disabled={pendingAction !== null || done}
            data-testid="review-approve"
          >
            {pendingAction === "approve" ? "处理中…" : "验收通过并完成"}
          </button>
          <button
            type="button"
            className="danger-action"
            onClick={() => submit("reject")}
            disabled={pendingAction !== null || done}
            data-testid="review-reject"
          >
            {pendingAction === "reject" ? "处理中…" : "验收驳回"}
          </button>
        </div>
      </div>
    </section>
  );
}

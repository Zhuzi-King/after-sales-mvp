"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { RequestFailure, createClientId, requestJson } from "@/lib/client-request";
import type { WorkOrderStatus } from "@/modules/work-orders/constants";
import type {
  WorkOrderDetailServiceRecord,
  WorkOrderDetailTypeCode,
} from "@/modules/work-orders/detail";
import {
  SERVICE_RESULTS,
  serviceRecordNotesLabel,
  serviceResultLabel,
  type ServiceRecordDraftView,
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
  initialDraft: ServiceRecordDraftView | null;
  draftStorageKey: string | null;
  canEdit: boolean;
};

type FormValues = {
  result: ServiceResultCode | "";
  actualFault: string;
  solution: string;
  notes: string;
};

type LocalDraft = FormValues & {
  clientRevision: number;
  baseVersion: number;
  savedAt: number;
};

type DraftStatus =
  | { kind: "idle" }
  | { kind: "restored"; updatedAt: string }
  | { kind: "pending" }
  | { kind: "saving" }
  | { kind: "saved"; updatedAt: string }
  | { kind: "offline"; message: string }
  | { kind: "error"; message: string }
  | { kind: "conflict"; message: string };

type SaveDraftResponse = {
  draft: ServiceRecordDraftView;
  applied: boolean;
};

type SaveRecordResponse = {
  workOrder: { id: string; version: number };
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

function initialValues(
  initialDraft: ServiceRecordDraftView | null,
  serviceRecord: WorkOrderDetailServiceRecord | null,
): FormValues {
  if (initialDraft) {
    return {
      result: initialDraft.result ?? "",
      actualFault: initialDraft.actualFault ?? "",
      solution: initialDraft.solution ?? "",
      notes: initialDraft.notes ?? "",
    };
  }
  return {
    result: serviceRecord?.result ?? "",
    actualFault: serviceRecord?.actualFault ?? "",
    solution: serviceRecord?.solution ?? "",
    notes: serviceRecord?.notes ?? "",
  };
}

function isLocalDraft(value: unknown): value is LocalDraft {
  if (typeof value !== "object" || value === null) return false;
  const draft = value as Partial<LocalDraft>;
  return (draft.result === "" || draft.result === "COMPLETED" || draft.result === "NOT_COMPLETED")
    && typeof draft.actualFault === "string"
    && typeof draft.solution === "string"
    && typeof draft.notes === "string"
    && typeof draft.clientRevision === "number"
    && Number.isInteger(draft.clientRevision)
    && draft.clientRevision >= 1
    && typeof draft.baseVersion === "number"
    && typeof draft.savedAt === "number";
}

function draftStatusText(status: DraftStatus) {
  switch (status.kind) {
    case "restored":
      return `已恢复上次草稿（${formatDateTime(status.updatedAt)}）`;
    case "pending":
      return "草稿已在本机修改，正在等待自动同步…";
    case "saving":
      return "草稿同步中…";
    case "saved":
      return `草稿已保存（${formatDateTime(status.updatedAt)}）`;
    case "offline":
      return status.message;
    case "error":
      return `草稿同步失败：${status.message}`;
    case "conflict":
      return status.message;
    default:
      return "";
  }
}

export function ServiceRecordPanel({
  order,
  serviceRecord,
  initialDraft,
  draftStorageKey,
  canEdit,
}: ServiceRecordPanelProps) {
  const router = useRouter();
  const [values, setValues] = useState<FormValues>(() => initialValues(initialDraft, serviceRecord));
  const [, setVersion] = useState(order.version);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [canRetrySave, setCanRetrySave] = useState(false);
  const [hasSavedRecord, setHasSavedRecord] = useState(Boolean(serviceRecord));
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(Boolean(initialDraft));
  const [submittingReview, setSubmittingReview] = useState(false);
  const [submittedForReview, setSubmittedForReview] = useState(false);
  const [draftStatus, setDraftStatus] = useState<DraftStatus>(() => (
    initialDraft ? { kind: "restored", updatedAt: initialDraft.updatedAt } : { kind: "idle" }
  ));

  const valuesRef = useRef(values);
  const versionRef = useRef(order.version);
  const revisionRef = useRef(initialDraft?.clientRevision ?? 0);
  const draftTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftAbortRef = useRef<AbortController | null>(null);
  const latestDraftRequestRef = useRef(0);
  const pendingSaveRef = useRef<{ signature: string; key: string } | null>(null);
  const submittingRef = useRef(false);
  const submittingReviewRef = useRef(false);
  const savedSuccessfullyRef = useRef(false);
  const draftStatusRef = useRef(draftStatus);
  const syncDraftRef = useRef<(nextValues: FormValues, revision: number) => Promise<void>>(async () => undefined);

  useEffect(() => {
    draftStatusRef.current = draftStatus;
  }, [draftStatus]);

  const isRepair = order.orderType === "REPAIR";
  const notesRequired = isRepair ? values.result === "NOT_COMPLETED" : true;
  const notesLabel = serviceRecordNotesLabel(order.orderType, values.result);
  const notesFieldLabel = isRepair && values.result !== "NOT_COMPLETED"
    ? `${notesLabel}（选填）`
    : `${notesLabel}（必填）`;

  useEffect(() => {
    if (order.version !== versionRef.current) {
      versionRef.current = order.version;
      setVersion(order.version);
    }
  }, [order.version]);

  function removeLocalDraft() {
    if (!draftStorageKey) return;
    try {
      window.localStorage.removeItem(draftStorageKey);
    } catch {
      // storage can be unavailable in restricted browsing modes
    }
  }

  function writeLocalDraft(draft: LocalDraft) {
    if (!draftStorageKey) return;
    try {
      window.localStorage.setItem(draftStorageKey, JSON.stringify(draft));
    } catch {
      // storage can be unavailable in restricted browsing modes
    }
  }

  async function syncDraft(nextValues: FormValues, revision: number) {
    if (!canEdit || submittingRef.current || savedSuccessfullyRef.current) return;
    const requestSeq = latestDraftRequestRef.current + 1;
    latestDraftRequestRef.current = requestSeq;
    draftAbortRef.current?.abort();
    const controller = new AbortController();
    draftAbortRef.current = controller;
    setDraftStatus({ kind: "saving" });
    try {
      const payload = await requestJson<SaveDraftResponse>(
        `/api/v1/work-orders/${order.id}/service-draft`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            clientRevision: revision,
            workOrderVersion: versionRef.current,
            result: nextValues.result || null,
            actualFault: nextValues.actualFault,
            solution: nextValues.solution,
            notes: nextValues.notes,
          }),
        },
        8000,
        controller.signal,
      );
      if (requestSeq !== latestDraftRequestRef.current || savedSuccessfullyRef.current) return;
      if (!payload.applied) {
        if (revision >= revisionRef.current) {
          setDraftStatus({ kind: "conflict", message: "草稿已在其他页面更新，请刷新页面恢复最新草稿" });
        }
        return;
      }
      if (revision >= revisionRef.current) {
        removeLocalDraft();
        setDraftStatus({ kind: "saved", updatedAt: payload.draft.updatedAt });
      }
    } catch (requestError) {
      if (requestSeq !== latestDraftRequestRef.current || savedSuccessfullyRef.current) return;
      const failure = requestError as RequestFailure;
      if (failure.code === "DRAFT_VERSION_CONFLICT") {
        setDraftStatus({ kind: "conflict", message: "工单已更新，草稿未同步；请刷新页面后重新编辑" });
        return;
      }
      if (failure.kind === "network") {
        setDraftStatus({
          kind: "offline",
          message: "网络较慢或已断开，草稿暂未同步到服务器；内容已保存在本机，请检查网络后点击“重试同步草稿”。",
        });
        return;
      }
      setDraftStatus({ kind: "error", message: failure.message || "请稍后重试" });
    }
  }
  useEffect(() => {
    syncDraftRef.current = syncDraft;
  });

  useEffect(() => {
    if (!canEdit || !draftStorageKey) return;
    let local: unknown = null;
    try {
      const raw = window.localStorage.getItem(draftStorageKey);
      if (!raw) return;
      local = JSON.parse(raw);
    } catch {
      return;
    }
    if (!isLocalDraft(local) || local.baseVersion !== versionRef.current) {
      removeLocalDraft();
      return;
    }
    if (local.clientRevision <= revisionRef.current) {
      removeLocalDraft();
      return;
    }
    const restored: FormValues = {
      result: local.result,
      actualFault: local.actualFault,
      solution: local.solution,
      notes: local.notes,
    };
    valuesRef.current = restored;
    revisionRef.current = local.clientRevision;
    setValues(restored);
    setHasUnsavedChanges(true);
    setDraftStatus({ kind: "pending" });
    void syncDraftRef.current(restored, local.clientRevision);
    // only restore once on mount; later edits are handled by field handlers
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    function handleOnline() {
      if (!canEdit || submittingRef.current || savedSuccessfullyRef.current) return;
      if (draftStatusRef.current.kind === "offline" || draftStatusRef.current.kind === "error") {
        void syncDraftRef.current(valuesRef.current, revisionRef.current);
      }
    }
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("online", handleOnline);
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
      draftAbortRef.current?.abort();
    };
  }, [canEdit]);

  function scheduleDraftSync(nextValues: FormValues, revision: number) {
    if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
    draftTimerRef.current = setTimeout(() => {
      draftTimerRef.current = null;
      void syncDraftRef.current(nextValues, revision);
    }, 700);
  }

  function handleFieldChange<K extends keyof FormValues>(key: K, value: FormValues[K]) {
    const nextValues = { ...valuesRef.current, [key]: value };
    valuesRef.current = nextValues;
    setValues(nextValues);
    setError(null);
    setNotice(null);
    setCanRetrySave(false);
    setHasUnsavedChanges(true);
    pendingSaveRef.current = null;
    savedSuccessfullyRef.current = false;
    const nextRevision = revisionRef.current + 1;
    revisionRef.current = nextRevision;
    writeLocalDraft({
      ...nextValues,
      clientRevision: nextRevision,
      baseVersion: versionRef.current,
      savedAt: Date.now(),
    });
    setDraftStatus({ kind: "pending" });
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      if (draftTimerRef.current) clearTimeout(draftTimerRef.current);
      setDraftStatus({
        kind: "offline",
        message: "当前网络不可用，草稿已保存在本机；恢复网络后会自动同步，也可点击“重试同步草稿”。",
      });
      return;
    }
    scheduleDraftSync(nextValues, nextRevision);
  }

  function handleRetryDraft() {
    setDraftStatus({ kind: "pending" });
    void syncDraftRef.current(valuesRef.current, revisionRef.current);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submittingRef.current || submittingReviewRef.current) return;
    const current = valuesRef.current;
    if (!current.result) {
      setError("请选择服务结果");
      return;
    }
    const signature = JSON.stringify({
      version: versionRef.current,
      result: current.result,
      actualFault: isRepair ? current.actualFault : null,
      solution: isRepair ? current.solution : null,
      notes: current.notes,
    });
    if (!pendingSaveRef.current || pendingSaveRef.current.signature !== signature) {
      pendingSaveRef.current = { signature, key: createClientId() };
    }
    const pending = pendingSaveRef.current;
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    draftAbortRef.current?.abort();
    latestDraftRequestRef.current += 1;
    savedSuccessfullyRef.current = false;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      const payload = await requestJson<SaveRecordResponse>(
        `/api/v1/work-orders/${order.id}/service-record`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            version: versionRef.current,
            result: current.result,
            actualFault: isRepair ? current.actualFault : null,
            solution: isRepair ? current.solution : null,
            notes: current.notes,
            idempotencyKey: pending.key,
          }),
        },
        15000,
      );
      savedSuccessfullyRef.current = true;
      pendingSaveRef.current = null;
      setCanRetrySave(false);
      setHasSavedRecord(true);
      setHasUnsavedChanges(false);
      removeLocalDraft();
      const nextVersion = typeof payload.workOrder?.version === "number"
        ? payload.workOrder.version
        : versionRef.current + 1;
      versionRef.current = nextVersion;
      setVersion(nextVersion);
      setDraftStatus({ kind: "idle" });
      setNotice("服务记录已保存");
      router.refresh();
    } catch (submitError) {
      const failure = submitError as RequestFailure;
      if (failure.kind === "network") {
        setCanRetrySave(true);
        setError("网络较慢或已断开，服务记录尚未确认保存。请检查网络后点击“重试保存服务记录”，系统会使用同一幂等键安全重试，不会生成重复记录。");
      } else if (
        failure.code === "WORK_ORDER_VERSION_CONFLICT"
        || failure.code === "INVALID_WORK_ORDER_STATE"
        || failure.code === "IDEMPOTENCY_KEY_CONFLICT"
      ) {
        pendingSaveRef.current = null;
        setCanRetrySave(false);
        setError(`${failure.message}。请刷新页面获取最新工单状态后再操作。`);
      } else {
        setCanRetrySave(false);
        setError(failure.message || "保存服务记录失败，请稍后重试");
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  async function handleSubmitReview() {
    if (submittingReviewRef.current || submittingRef.current) return;
    if (!hasSavedRecord || hasUnsavedChanges) {
      setError("请先保存服务记录后再提交验收");
      return;
    }
    if (draftTimerRef.current) {
      clearTimeout(draftTimerRef.current);
      draftTimerRef.current = null;
    }
    draftAbortRef.current?.abort();
    latestDraftRequestRef.current += 1;
    submittingReviewRef.current = true;
    setSubmittingReview(true);
    setError(null);
    setNotice(null);
    try {
      const payload = await requestJson<SaveRecordResponse>(
        `/api/v1/work-orders/${order.id}/submit-review`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ version: versionRef.current }),
        },
        15000,
      );
      const nextVersion = typeof payload.workOrder?.version === "number"
        ? payload.workOrder.version
        : versionRef.current + 1;
      versionRef.current = nextVersion;
      setVersion(nextVersion);
      setSubmittedForReview(true);
      setNotice(order.reviewNote ? "已重新提交验收，等待客服验收" : "已提交验收，等待客服验收");
      router.refresh();
    } catch (submitError) {
      const failure = submitError as RequestFailure;
      if (failure.kind === "network") {
        setError("网络较慢或已断开，尚未确认提交验收结果；请刷新页面确认工单状态后再操作。");
      } else if (
        failure.code === "WORK_ORDER_VERSION_CONFLICT"
        || failure.code === "INVALID_WORK_ORDER_STATE"
        || failure.code === "SERVICE_RECORD_REQUIRED"
        || failure.code === "SERVICE_RECORD_INCOMPLETE"
      ) {
        setError(`${failure.message}。请刷新页面获取最新工单状态后再操作。`);
      } else {
        setError(failure.message || "提交验收失败，请稍后重试");
      }
    } finally {
      submittingReviewRef.current = false;
      setSubmittingReview(false);
    }
  }

  const showDraftRetry = draftStatus.kind === "offline" || draftStatus.kind === "error";
  const draftStatusClassName = draftStatus.kind === "offline" || draftStatus.kind === "error" || draftStatus.kind === "conflict"
    ? "service-draft-status service-draft-status-warning"
    : "service-draft-status";
  const formLocked = submitting || submittingReview || submittedForReview;
  const submitReviewDisabled = formLocked
    || !hasSavedRecord
    || hasUnsavedChanges
    || submittedForReview;
  const saveButtonLabel = submitting
    ? "保存中…"
    : canRetrySave
      ? "重试保存服务记录"
      : "保存服务记录";
  const submitReviewLabel = submittingReview
    ? "提交验收中…"
    : order.reviewNote
      ? "重新提交验收"
      : "提交验收";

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
              ? "维修工单必须填写实际故障与解决方案；服务未完成时必须填写原因和后续建议。编辑内容会自动保存为草稿，刷新后可恢复；保存服务记录后草稿清除，提交验收后锁定。"
              : order.orderType === "INSPECTION"
                ? "巡检工单填写巡检结果；服务未完成时必须填写原因和后续建议。编辑内容会自动保存为草稿，刷新后可恢复；保存服务记录后草稿清除，提交验收后锁定。"
                : "安装工单填写安装情况；服务未完成时必须填写原因和后续建议。编辑内容会自动保存为草稿，刷新后可恢复；保存服务记录后草稿清除，提交验收后锁定。"}
          </p>
          <label>服务结果（必填）
            <select
              value={values.result}
              onChange={(event) => handleFieldChange("result", event.target.value as ServiceResultCode | "")}
              disabled={formLocked}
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
                  value={values.actualFault}
                  onChange={(event) => handleFieldChange("actualFault", event.target.value)}
                  rows={3}
                  maxLength={2000}
                  disabled={formLocked}
                  data-testid="service-actual-fault"
                />
              </label>
              <label>解决方案（必填）
                <textarea
                  value={values.solution}
                  onChange={(event) => handleFieldChange("solution", event.target.value)}
                  rows={3}
                  maxLength={2000}
                  disabled={formLocked}
                  data-testid="service-solution"
                />
              </label>
            </>
          ) : null}
          <label>{notesFieldLabel}
            <textarea
              value={values.notes}
              onChange={(event) => handleFieldChange("notes", event.target.value)}
              rows={4}
              maxLength={2000}
              disabled={formLocked}
              required={notesRequired}
              data-testid="service-notes"
            />
          </label>
          <div className="service-draft-bar">
            <p
              role="status"
              className={draftStatusClassName}
              data-testid="service-draft-status"
            >
              {draftStatusText(draftStatus)}
            </p>
            {showDraftRetry ? (
              <button
                type="button"
                className="secondary-action"
                onClick={handleRetryDraft}
                disabled={formLocked}
                data-testid="service-draft-retry"
              >
                重试同步草稿
              </button>
            ) : null}
          </div>
          <div className="tech-create-actions service-record-actions">
            <button
              type="submit"
              className="primary-action"
              disabled={formLocked}
              data-testid="service-save"
            >
              {saveButtonLabel}
            </button>
            <button
              type="button"
              className="secondary-action"
              onClick={handleSubmitReview}
              disabled={submitReviewDisabled}
              data-testid="service-submit-review"
            >
              {submitReviewLabel}
            </button>
          </div>
          <p className="manual-form-note" data-testid="service-submit-hint">
            {!hasSavedRecord || hasUnsavedChanges
              ? "请先保存服务记录后再提交验收；提交验收后服务记录将锁定。"
              : "提交验收后服务记录将锁定，等待客服或管理员验收。"}
          </p>
          {notice ? <p role="status" className="form-notice" data-testid="service-notice">{notice}</p> : null}
          {error ? <p role="alert" className="form-error" data-testid="service-error">{error}</p> : null}
        </form>
      )}
    </section>
  );
}

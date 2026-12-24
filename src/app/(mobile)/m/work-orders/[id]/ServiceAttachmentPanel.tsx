"use client";

import { useEffect, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { RequestFailure, createClientId, requestJson } from "@/lib/client-request";
import {
  ATTACHMENT_CATEGORY_LABELS,
  type WorkOrderDetailAttachment,
} from "@/modules/work-orders/detail";

type ServiceAttachmentPanelProps = {
  orderId: string;
  attachments: WorkOrderDetailAttachment[];
  canUpload: boolean;
  isReadOnlyFormerAssignee?: boolean;
};

type UploadTask = {
  id: string;
  file: File;
  idempotencyKey: string;
  status: "uploading" | "failed";
  error: string | null;
};

type UploadResponse = {
  attachment: WorkOrderDetailAttachment;
  created: boolean;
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

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function sortAttachments(items: WorkOrderDetailAttachment[]) {
  return [...items].sort((left, right) => (
    left.createdAt === right.createdAt
      ? left.id.localeCompare(right.id)
      : left.createdAt.localeCompare(right.createdAt)
  ));
}

export function ServiceAttachmentPanel({
  orderId,
  attachments,
  canUpload,
  isReadOnlyFormerAssignee = false,
}: ServiceAttachmentPanelProps) {
  const router = useRouter();
  const [uploadedItems, setUploadedItems] = useState<WorkOrderDetailAttachment[]>([]);
  const [queue, setQueue] = useState<UploadTask[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadNotice, setUploadNotice] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);

  useEffect(() => {
    const updateOnline = () => setIsOnline(navigator.onLine !== false);
    updateOnline();
    window.addEventListener("online", updateOnline);
    window.addEventListener("offline", updateOnline);
    return () => {
      window.removeEventListener("online", updateOnline);
      window.removeEventListener("offline", updateOnline);
    };
  }, []);

  const items = sortAttachments([
    ...new Map(
      [...attachments, ...uploadedItems].map((item) => [item.id, item]),
    ).values(),
  ]);

  const uploading = queue.some((task) => task.status === "uploading");

  async function uploadTask(task: UploadTask) {
    setQueue((previous) => previous.map((item) => (
      item.id === task.id ? { ...item, status: "uploading", error: null } : item
    )));
    setUploadError(null);
    setUploadNotice(null);
    const formData = new FormData();
    formData.append("photo", task.file, task.file.name);
    formData.append("idempotencyKey", task.idempotencyKey);
    try {
      const result = await requestJson<UploadResponse>(
        `/api/v1/work-orders/${orderId}/attachments`,
        { method: "POST", body: formData },
        20000,
      );
      setUploadedItems((previous) => sortAttachments([
        ...previous.filter((item) => item.id !== result.attachment.id),
        result.attachment,
      ]));
      setQueue((previous) => previous.filter((item) => item.id !== task.id));
      setUploadNotice(result.created ? `已上传 ${result.attachment.originalName}` : `${result.attachment.originalName} 已上传，无需重复提交`);
      router.refresh();
    } catch (error) {
      const failure = error as RequestFailure;
      const message = failure.kind === "network"
        ? "网络较慢或已断开，照片未上传成功。请检查网络后点击“重试上传”，系统会使用同一上传幂等键安全重传，不会生成重复附件。"
        : failure.message || "照片上传失败，请稍后重试";
      setQueue((previous) => previous.map((item) => (
        item.id === task.id ? { ...item, status: "failed", error: message } : item
      )));
      setUploadError(message);
    }
  }

  async function handleFiles(event: ChangeEvent<HTMLInputElement>) {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (!canUpload || selected.length === 0) return;
    const batch = selected.slice(0, 5);
    if (selected.length > 5) {
      setUploadError("一次最多选择 5 张照片，已保留前 5 张，请稍后继续选择。");
    }
    const tasks: UploadTask[] = batch.map((file) => ({
      id: createClientId(),
      file,
      idempotencyKey: createClientId(),
      status: "uploading",
      error: null,
    }));
    setQueue((previous) => [...previous, ...tasks]);
    for (const task of tasks) {
      await uploadTask(task);
    }
  }

  function handleRetry(task: UploadTask) {
    if (task.status === "uploading") return;
    void uploadTask(task);
  }

  return (
    <section className="tech-create-card service-attachment-card" data-testid="mobile-attachments">
      <h2>现场照片附件</h2>
      {canUpload ? (
        <>
          <p className="manual-form-note">
            支持 JPEG、PNG、WebP 图片；单张不超过 8 MB，每张工单最多 10 个附件。照片仅通过登录权限校验后读取，不提供公开链接；弱网中断时可安全重试，不会生成重复附件。
          </p>
          {!isOnline ? (
            <p role="status" className="service-draft-status service-draft-status-warning" data-testid="attachment-offline-hint">
              当前网络不可用，恢复网络后再上传照片。
            </p>
          ) : null}
          <div className="tech-photo-actions">
            <label className={`tech-photo-button ${uploading ? "tech-photo-button-disabled" : ""}`}>
              拍照上传
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                capture="environment"
                onChange={handleFiles}
                disabled={uploading}
                data-testid="service-photo-camera"
              />
            </label>
            <label className={`tech-photo-button tech-photo-button-secondary ${uploading ? "tech-photo-button-disabled" : ""}`}>
              从相册选择
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                onChange={handleFiles}
                disabled={uploading}
                data-testid="service-photo-gallery"
              />
            </label>
          </div>
        </>
      ) : (
        <p className="manual-form-note" data-testid="attachment-readonly-hint">
          {isReadOnlyFormerAssignee
            ? "改派后你只能查看本工单的现场照片，不能继续上传。"
            : "只有服务中的当前负责人可以上传现场照片；其他状态仅可查看已有附件。"}
        </p>
      )}
      {queue.length > 0 ? (
        <ul className="tech-upload-queue" data-testid="attachment-upload-queue">
          {queue.map((task) => (
            <li key={task.id} data-testid="attachment-upload-task">
              <div>
                <strong>{task.file.name}</strong>
                <span>{formatFileSize(task.file.size)} · {task.status === "uploading" ? "上传中…" : "上传失败"}</span>
                {task.error ? <p role="alert" className="form-error">{task.error}</p> : null}
              </div>
              {task.status === "failed" ? (
                <button
                  type="button"
                  className="secondary-action"
                  onClick={() => handleRetry(task)}
                  disabled={uploading}
                  data-testid="attachment-upload-retry"
                >
                  重试上传
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {uploadNotice ? <p role="status" className="form-notice" data-testid="attachment-upload-notice">{uploadNotice}</p> : null}
      {uploadError ? <p role="alert" className="form-error" data-testid="attachment-upload-error">{uploadError}</p> : null}
      {items.length === 0 ? (
        <p className="repair-empty-hint">暂无附件</p>
      ) : (
        <ul className="mobile-attachment-list" data-testid="mobile-attachment-list">
          {items.map((attachment) => {
            const contentUrl = `/api/v1/work-orders/${orderId}/attachments/${attachment.id}/content`;
            return (
              <li key={attachment.id} data-testid="mobile-attachment-item">
                <a href={contentUrl} target="_blank" rel="noreferrer" className="mobile-attachment-thumb">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={contentUrl} alt={attachment.originalName} loading="lazy" />
                </a>
                <div className="mobile-attachment-meta">
                  <strong>{attachment.originalName}</strong>
                  <span>
                    {ATTACHMENT_CATEGORY_LABELS[attachment.category] ?? attachment.category}
                    {" · "}
                    {formatFileSize(attachment.sizeBytes)}
                    {" · "}
                    {formatDateTime(attachment.createdAt)}
                  </span>
                  <a href={contentUrl} target="_blank" rel="noreferrer" data-testid={`attachment-view-${attachment.id}`}>
                    查看原图
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { NotificationListResult } from "@/modules/notifications/notifications";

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

export function NotificationCenter({
  result,
  unreadOnly,
  basePath,
  workOrderBasePath,
}: {
  result: NotificationListResult;
  unreadOnly: boolean;
  basePath: string;
  workOrderBasePath: string;
}) {
  const router = useRouter();
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  function pageHref(page: number, onlyUnread: boolean) {
    const params = new URLSearchParams();
    if (onlyUnread) params.set("unreadOnly", "true");
    if (page > 1) params.set("page", String(page));
    const query = params.toString();
    return query ? `${basePath}?${query}` : basePath;
  }

  async function markRead(notificationId: string) {
    if (pendingId || markingAll) return;
    setPendingId(notificationId);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/v1/notifications/${notificationId}/read`, { method: "POST" });
      const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      if (!response.ok) throw new Error(payload?.error?.message ?? "操作失败，请稍后重试");
      setNotice("已标为已读");
      router.refresh();
    } catch (markError) {
      setError(markError instanceof Error ? markError.message : "操作失败，请稍后重试");
    } finally {
      setPendingId(null);
    }
  }

  async function markAllRead() {
    if (markingAll || pendingId) return;
    setMarkingAll(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/v1/notifications/read-all", { method: "POST" });
      const payload = await response.json().catch(() => null) as { error?: { message?: string } } | null;
      if (!response.ok) throw new Error(payload?.error?.message ?? "操作失败，请稍后重试");
      setNotice("已将全部未读通知标为已读");
      router.refresh();
    } catch (markError) {
      setError(markError instanceof Error ? markError.message : "操作失败，请稍后重试");
    } finally {
      setMarkingAll(false);
    }
  }

  const totalPages = Math.max(1, Math.ceil(result.total / result.pageSize));

  return (
    <div className="notification-center" data-testid="notification-center">
      <section className="repair-section notification-toolbar-card">
        <div className="notification-toolbar">
          <nav className="notification-tabs" aria-label="通知筛选">
            <Link
              href={pageHref(1, false)}
              className={!unreadOnly ? "notification-tab notification-tab-active" : "notification-tab"}
              data-testid="notification-tab-all"
            >
              全部 <span>{result.total}</span>
            </Link>
            <Link
              href={pageHref(1, true)}
              className={unreadOnly ? "notification-tab notification-tab-active" : "notification-tab"}
              data-testid="notification-tab-unread"
            >
              未读 <span>{result.unreadCount}</span>
            </Link>
          </nav>
          <button
            type="button"
            className="secondary-action"
            onClick={markAllRead}
            disabled={markingAll || result.unreadCount === 0}
            data-testid="notification-mark-all"
          >
            {markingAll ? "处理中…" : "全部标为已读"}
          </button>
        </div>
        <p className="manual-form-note">
          仅显示当前账号收到的站内通知；未读 {result.unreadCount} 条，当前筛选共 {result.total} 条。
        </p>
        {notice ? <p role="status" className="form-notice" data-testid="notification-notice">{notice}</p> : null}
        {error ? <p role="alert" className="form-error" data-testid="notification-error">{error}</p> : null}
      </section>

      {result.notifications.length === 0 ? (
        <p className="repair-empty-hint" data-testid="notification-empty">
          {unreadOnly ? "暂无未读通知" : "暂无站内通知"}
        </p>
      ) : (
        <ul className="notification-list" data-testid="notification-list">
          {result.notifications.map((notification) => (
            <li
              key={notification.id}
              className={notification.readAt ? "notification-item" : "notification-item notification-item-unread"}
              data-testid={`notification-item-${notification.id}`}
            >
              <div className="notification-item-head">
                <strong>{notification.title}</strong>
                <span className={notification.readAt ? "notification-read-tag" : "notification-unread-tag"}>
                  {notification.readAt ? "已读" : "未读"}
                </span>
              </div>
              <p>{notification.content}</p>
              <div className="notification-item-meta">
                <span>{formatDateTime(notification.createdAt)}</span>
                {notification.workOrderNo ? <span>工单：{notification.workOrderNo}</span> : null}
              </div>
              <div className="notification-item-actions">
                {notification.workOrderId ? (
                  <Link
                    className="secondary-action"
                    href={`${workOrderBasePath}/${notification.workOrderId}`}
                    data-testid={`notification-work-order-${notification.id}`}
                  >
                    查看工单
                  </Link>
                ) : null}
                {!notification.readAt ? (
                  <button
                    type="button"
                    className="secondary-action"
                    onClick={() => markRead(notification.id)}
                    disabled={pendingId === notification.id || markingAll}
                    data-testid={`notification-mark-read-${notification.id}`}
                  >
                    {pendingId === notification.id ? "处理中…" : "标为已读"}
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {result.total > result.pageSize ? (
        <div className="pagination-bar" data-testid="notification-pagination">
          <span>共 {result.total} 条，第 {result.page} / {totalPages} 页</span>
          <div className="row-actions">
            {result.page > 1 ? (
              <Link className="secondary-action" href={pageHref(result.page - 1, unreadOnly)}>上一页</Link>
            ) : (
              <span className="secondary-action secondary-action-disabled">上一页</span>
            )}
            {result.page < totalPages ? (
              <Link className="secondary-action" href={pageHref(result.page + 1, unreadOnly)}>下一页</Link>
            ) : (
              <span className="secondary-action secondary-action-disabled">下一页</span>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

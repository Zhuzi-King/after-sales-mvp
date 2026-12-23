import { WORK_ORDER_SOURCE_LABELS, WORK_ORDER_STATUS_LABELS } from "@/modules/work-orders/constants";
import type { WorkOrderDuplicateHint } from "@/modules/work-orders/duplicate-hints";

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

function matchReasonLabel(reason: "SAME_SERIAL_NO" | "SAME_DEVICE") {
  return reason === "SAME_SERIAL_NO" ? "同 SN" : "同设备";
}

export function DuplicateHintNotice({
  hint,
  emptyText = "未发现同 SN 或同设备的其他未完成工单。",
}: {
  hint: WorkOrderDuplicateHint;
  emptyText?: string;
}) {
  if (!hint.suspected) {
    return <p className="repair-empty-hint" data-testid="duplicate-hint-empty">{emptyText}</p>;
  }
  return (
    <div className="repair-warning" data-testid="duplicate-hint">
      <strong>疑似重复：发现 {hint.relatedOrders.length} 张同 SN 或同设备的未完成工单</strong>
      <p>系统不会自动合并或删除，请人工核对后按权限处理。</p>
      <ul className="repair-related-list">
        {hint.relatedOrders.map((related) => (
          <li key={related.workOrderId}>
            <strong>{related.orderNo}</strong>
            <span>{WORK_ORDER_STATUS_LABELS[related.status] ?? related.status}</span>
            <span>{WORK_ORDER_SOURCE_LABELS[related.source] ?? related.source}</span>
            <span>{formatDateTime(related.createdAt)}</span>
            <span className="repair-related-reason">{related.matchReasons.map(matchReasonLabel).join("、")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

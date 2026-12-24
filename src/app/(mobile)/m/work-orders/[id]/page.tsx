import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ApiError } from "@/lib/api";
import { requireMobilePage } from "@/modules/auth/page-guards";
import { getWorkOrderAccess } from "@/modules/work-orders/access";
import {
  WORK_ORDER_PRIORITY_LABELS,
  WORK_ORDER_SOURCE_LABELS,
  WORK_ORDER_STATUS_LABELS,
  type WorkOrderStatus,
} from "@/modules/work-orders/constants";
import {
  detailFeeText,
  detailHandlingMethodText,
  detailServiceTypeText,
  displayText,
  EMPTY_FIELD_TEXT,
} from "@/modules/work-orders/detail-display";
import { type WorkOrderDetail, workOrderEventActionLabel } from "@/modules/work-orders/detail";
import { getWorkOrderDetail } from "@/modules/work-orders/detail-service";
import { WORK_ORDER_TASK_LABELS, WORK_ORDER_TYPE_LABELS } from "@/modules/work-orders/manual-create";
import { getServiceRecordDraft } from "@/modules/work-orders/service-record-draft-service";
import type { ServiceRecordDraftView } from "@/modules/work-orders/service-record";
import { ServiceAttachmentPanel } from "./ServiceAttachmentPanel";
import { ServiceRecordPanel } from "./ServiceRecordPanel";
import { TechnicianActionPanel } from "./TechnicianActionPanel";

type Context = { params: Promise<{ id: string }> };

function formatDateTime(value: string | null) {
  if (!value) return EMPTY_FIELD_TEXT;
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

function statusText(status: WorkOrderStatus | null) {
  return status ? WORK_ORDER_STATUS_LABELS[status] ?? status : EMPTY_FIELD_TEXT;
}

export default async function MobileWorkOrderDetailPage({ params }: Context) {
  const user = await requireMobilePage();
  const { id } = await params;
  const parsedId = z.uuid().safeParse(id);
  if (!parsedId.success) notFound();

  let order: WorkOrderDetail;
  try {
    order = await getWorkOrderDetail(user, parsedId.data);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 404 || error.status === 403)) notFound();
    throw error;
  }

  const previousAssigneeIds = order.events
    .map((event) => event.toAssigneeId)
    .filter((assigneeId): assigneeId is string => Boolean(assigneeId));
  const access = getWorkOrderAccess(user, {
    assigneeId: order.assigneeId,
    previousAssigneeIds,
    status: order.status,
  });
  const canEditRecord = access === "CURRENT_ASSIGNEE" && order.status === "IN_SERVICE";
  let initialDraft: ServiceRecordDraftView | null = null;
  if (canEditRecord) {
    try {
      initialDraft = await getServiceRecordDraft(user, order.id);
    } catch (draftError) {
      if (!(draftError instanceof ApiError && [403, 404, 409].includes(draftError.status))) throw draftError;
    }
  }

  return (
    <div className="tech-create-stack" data-testid="mobile-work-order-detail">
      <Link className="tech-back-link" href="/m/tasks">← 返回我的任务</Link>

      <section className="tech-create-card">
        <span className="eyebrow">移动端 · 工单详情</span>
        <h1>{order.orderNo}</h1>
        <div className="repair-card-tags">
          <span className={`status-tag repair-status-${order.status.toLowerCase()}`}>
            {WORK_ORDER_STATUS_LABELS[order.status]}
          </span>
          <span className="repair-photo-count">{WORK_ORDER_TYPE_LABELS[order.orderType]}</span>
          <span className="repair-photo-count">{WORK_ORDER_SOURCE_LABELS[order.source]}</span>
        </div>
      </section>

      <TechnicianActionPanel
        order={{
          id: order.id,
          status: order.status,
          version: order.version,
        }}
        isCurrentAssignee={access === "CURRENT_ASSIGNEE"}
        isFormerAssignee={access === "FORMER_ASSIGNEE"}
      />

      <section className="tech-create-card" data-testid="mobile-order-info">
        <h2>现场与设备信息</h2>
        <dl className="repair-kv mobile-kv">
          <div><dt>联系人</dt><dd>{displayText(order.contactName)}</dd></div>
          <div><dt>联系电话</dt><dd>{displayText(order.contactPhone)}</dd></div>
          <div><dt>门店名称</dt><dd>{displayText(order.storeNameInput)}</dd></div>
          <div><dt>设备 SN</dt><dd>{displayText(order.serialNoSnapshot)}</dd></div>
          <div><dt>产品系列</dt><dd>{displayText(order.productSeries)}</dd></div>
          <div><dt>产品型号</dt><dd>{displayText(order.productModel)}</dd></div>
          <div><dt>期望上门时间</dt><dd>{formatDateTime(order.expectedVisitAt)}</dd></div>
          <div><dt>优先级</dt><dd>{WORK_ORDER_PRIORITY_LABELS[order.priority]}</dd></div>
          <div><dt>服务类型</dt><dd>{detailServiceTypeText(order.orderType, order.serviceType)}</dd></div>
          <div><dt>处理方式</dt><dd>{detailHandlingMethodText(order.handlingMethod)}</dd></div>
          <div><dt>约定费用</dt><dd>{detailFeeText(order.orderType, order.feeAmount)}</dd></div>
          <div className="repair-kv-wide"><dt>服务地址</dt><dd>{displayText(order.serviceAddress)}</dd></div>
          <div className="repair-kv-wide">
            <dt>{WORK_ORDER_TASK_LABELS[order.orderType]}</dt>
            <dd>{displayText(order.faultDescription)}</dd>
          </div>
        </dl>
      </section>

      <section className="tech-create-card" data-testid="mobile-order-progress">
        <h2>履约信息</h2>
        <dl className="repair-kv mobile-kv">
          <div><dt>负责人</dt><dd>{order.assignee ? `${order.assignee.name}（${order.assignee.username}）` : EMPTY_FIELD_TEXT}</dd></div>
          <div><dt>派单人</dt><dd>{order.dispatcher ? `${order.dispatcher.name}（${order.dispatcher.username}）` : EMPTY_FIELD_TEXT}</dd></div>
          <div><dt>派单时间</dt><dd>{formatDateTime(order.dispatchedAt)}</dd></div>
          <div><dt>接单时间</dt><dd>{formatDateTime(order.acceptedAt)}</dd></div>
          <div><dt>到场时间</dt><dd>{formatDateTime(order.arrivedAt)}</dd></div>
          <div><dt>创建时间</dt><dd>{formatDateTime(order.createdAt)}</dd></div>
        </dl>
      </section>

      <ServiceRecordPanel
        order={{
          id: order.id,
          orderType: order.orderType,
          status: order.status,
          version: order.version,
          reviewNote: order.reviewNote,
        }}
        serviceRecord={order.serviceRecord}
        initialDraft={initialDraft}
        draftStorageKey={canEditRecord ? `after-sales:service-draft:${order.id}:${user.id}` : null}
        canEdit={canEditRecord}
      />

      <ServiceAttachmentPanel
        orderId={order.id}
        attachments={order.attachments}
        canUpload={canEditRecord}
        isReadOnlyFormerAssignee={access === "FORMER_ASSIGNEE"}
      />

      <section className="tech-create-card" data-testid="mobile-order-history">
        <h2>状态历史</h2>
        {order.events.length === 0 ? (
          <p className="repair-empty-hint">暂无状态历史</p>
        ) : (
          <ol className="mobile-history-list">
            {order.events.map((event) => (
              <li key={event.id}>
                <strong>{workOrderEventActionLabel(event.action)}</strong>
                <span>{formatDateTime(event.createdAt)}</span>
                <p>
                  {event.fromStatus === event.toStatus
                    ? statusText(event.toStatus)
                    : `${statusText(event.fromStatus)} → ${statusText(event.toStatus)}`}
                  {" · "}
                  {event.actorNameSnapshot.trim() || EMPTY_FIELD_TEXT}
                </p>
                {event.reason ? <p>{event.reason}</p> : null}
              </li>
            ))}
          </ol>
        )}
      </section>
    </div>
  );
}

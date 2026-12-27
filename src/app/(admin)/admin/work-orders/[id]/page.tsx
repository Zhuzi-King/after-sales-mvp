import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { ApiError } from "@/lib/api";
import { requireBackendPage } from "@/modules/auth/page-guards";
import {
  WORK_ORDER_CANCEL_TYPE_LABELS,
  WORK_ORDER_PRIORITY_LABELS,
  WORK_ORDER_SOURCE_LABELS,
  WORK_ORDER_STATUS_LABELS,
  type WorkOrderStatus,
} from "@/modules/work-orders/constants";
import {
  ATTACHMENT_CATEGORY_LABELS,
  workOrderEventActionLabel,
  type WorkOrderDetail,
  type WorkOrderDetailEvent,
  type WorkOrderDetailPerson,
} from "@/modules/work-orders/detail";
import {
  detailFeeText,
  detailHandlingMethodText,
  detailServiceTypeText,
  displayText,
  EMPTY_FIELD_TEXT,
  NOT_APPLICABLE_TEXT,
} from "@/modules/work-orders/detail-display";
import { getWorkOrderDetail } from "@/modules/work-orders/detail-service";
import { listActiveDispatchTechnicians } from "@/modules/work-orders/dispatch-service";
import { WORK_ORDER_TASK_LABELS, WORK_ORDER_TYPE_LABELS } from "@/modules/work-orders/manual-create";
import { serviceRecordNotesLabel, serviceResultLabel } from "@/modules/work-orders/service-record";
import { WorkOrderDispatchActions } from "./WorkOrderDispatchActions";
import { WorkOrderReviewActions } from "./WorkOrderReviewActions";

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

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function personText(person: WorkOrderDetailPerson) {
  return `${person.name}（${person.username}）`;
}

function personOrEmpty(person: WorkOrderDetailPerson | null) {
  return person ? personText(person) : EMPTY_FIELD_TEXT;
}

function customerText(order: WorkOrderDetail) {
  if (!order.customer) return `${EMPTY_FIELD_TEXT}（未关联客户）`;
  const status = order.customer.status === "DISABLED" ? "，已停用" : "";
  return `${order.customer.name}（${order.customer.customerCode}${status}）`;
}

function storeText(order: WorkOrderDetail) {
  if (!order.store) return `${EMPTY_FIELD_TEXT}（未关联门店）`;
  const status = order.store.status === "DISABLED" ? "，已停用" : "";
  return `${order.store.name}（${order.store.storeCode}${status}）`;
}

function deviceText(order: WorkOrderDetail) {
  if (!order.device) return `${EMPTY_FIELD_TEXT}（未匹配设备档案）`;
  return `${order.device.deviceCode}（${order.device.status === "ACTIVE" ? "启用" : "已停用"}）`;
}

function creatorAccountText(order: WorkOrderDetail) {
  if (order.creator) return personText(order.creator);
  if (order.creatorType === "CUSTOMER") return NOT_APPLICABLE_TEXT;
  return displayText(order.createdBy);
}

function assigneeText(order: WorkOrderDetail) {
  if (!order.assignee) return `${EMPTY_FIELD_TEXT}（未分派）`;
  const meta = [
    order.assignee.username,
    order.assignee.workerType === "OUTSOURCED" ? "外包" : "内部",
    ...(order.assignee.status === "DISABLED" ? ["已停用"] : []),
  ];
  return `${order.assignee.name}（${meta.join("，")}）`;
}

function dispatcherText(order: WorkOrderDetail) {
  if (!order.dispatcher) return displayText(order.dispatchedBy);
  const meta = [order.dispatcher.username];
  if (order.source === "TECHNICIAN_MANUAL" && order.dispatchedBy === order.assigneeId) {
    meta.push("本人", "自动");
  }
  return `${order.dispatcher.name}（${meta.join("，")}）`;
}

function confirmerText(order: WorkOrderDetail) {
  if (order.confirmer) return personText(order.confirmer);
  return order.source === "CUSTOMER_QR" ? EMPTY_FIELD_TEXT : NOT_APPLICABLE_TEXT;
}

function confirmedAtText(order: WorkOrderDetail) {
  if (order.confirmedAt) return formatDateTime(order.confirmedAt);
  return order.source === "CUSTOMER_QR" ? EMPTY_FIELD_TEXT : NOT_APPLICABLE_TEXT;
}

function cancelTypeText(order: WorkOrderDetail) {
  if (!order.cancelType && !order.cancelReason && order.status !== "CANCELLED") {
    return NOT_APPLICABLE_TEXT;
  }
  return order.cancelType
    ? WORK_ORDER_CANCEL_TYPE_LABELS[order.cancelType] ?? order.cancelType
    : EMPTY_FIELD_TEXT;
}

function cancelReasonText(order: WorkOrderDetail) {
  if (!order.cancelType && !order.cancelReason && order.status !== "CANCELLED") {
    return NOT_APPLICABLE_TEXT;
  }
  return displayText(order.cancelReason);
}

function statusText(status: WorkOrderStatus | null) {
  return status ? WORK_ORDER_STATUS_LABELS[status] ?? status : EMPTY_FIELD_TEXT;
}

function statusChangeText(event: WorkOrderDetailEvent) {
  if (!event.fromStatus && !event.toStatus) return NOT_APPLICABLE_TEXT;
  if (!event.fromStatus) return `${EMPTY_FIELD_TEXT} → ${statusText(event.toStatus)}`;
  if (!event.toStatus) return `${statusText(event.fromStatus)} → ${EMPTY_FIELD_TEXT}`;
  if (event.fromStatus === event.toStatus) return `${statusText(event.fromStatus)}（未变化）`;
  return `${statusText(event.fromStatus)} → ${statusText(event.toStatus)}`;
}

function assigneeChangeText(event: WorkOrderDetailEvent) {
  if (!event.fromAssigneeId && !event.toAssigneeId && !event.fromAssignee && !event.toAssignee) {
    return NOT_APPLICABLE_TEXT;
  }
  const fromName = event.fromAssignee
    ? personText(event.fromAssignee)
    : event.fromAssigneeId ?? EMPTY_FIELD_TEXT;
  const toName = event.toAssignee
    ? personText(event.toAssignee)
    : event.toAssigneeId ?? EMPTY_FIELD_TEXT;
  return `${fromName} → ${toName}`;
}

function actorText(event: WorkOrderDetailEvent) {
  const snapshot = event.actorNameSnapshot.trim();
  if (snapshot) return snapshot;
  return event.actor ? personText(event.actor) : EMPTY_FIELD_TEXT;
}

export default async function WorkOrderDetailPage({ params }: Context) {
  const user = await requireBackendPage("work-orders:read");
  const { id } = await params;
  const parsedId = z.uuid().safeParse(id);
  if (!parsedId.success) notFound();

  let order: WorkOrderDetail;
  try {
    order = await getWorkOrderDetail(user, parsedId.data);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) notFound();
    throw error;
  }

  const canDispatch = user.role === "ADMIN" || user.role === "CUSTOMER_SERVICE";
  const canOperateAssignee = order.status === "PENDING_DISPATCH"
    || order.status === "PENDING_ACCEPT"
    || order.status === "PENDING_VISIT";
  const dispatchTechnicians = canDispatch && canOperateAssignee
    ? await listActiveDispatchTechnicians()
    : [];

  return (
    <div className="content-stack" data-testid="work-order-detail">
      <Link className="detail-back-link" href="/admin/work-orders">← 返回工单列表</Link>

      <section className="page-heading">
        <span className="eyebrow">工单中心 · 工单详情</span>
        <h1>{order.orderNo}</h1>
        <div className="repair-card-tags">
          <span className={`status-tag repair-status-${order.status.toLowerCase()}`}>
            {WORK_ORDER_STATUS_LABELS[order.status]}
          </span>
          <span className="repair-photo-count">{WORK_ORDER_TYPE_LABELS[order.orderType]}</span>
          <span className="repair-photo-count">{WORK_ORDER_SOURCE_LABELS[order.source]}</span>
          <span className="repair-photo-count">优先级：{WORK_ORDER_PRIORITY_LABELS[order.priority]}</span>
        </div>
        <p>查看完整创建信息、派单与履约记录、服务与费用、附件及状态历史；空值明确显示“未填写”或“不适用”。</p>
      </section>

      {canDispatch ? (
        <WorkOrderDispatchActions
          order={{
            id: order.id,
            orderNo: order.orderNo,
            status: order.status,
            version: order.version,
            assigneeId: order.assigneeId,
            assigneeName: order.assignee ? personText(order.assignee) : null,
          }}
          technicians={dispatchTechnicians}
        />
      ) : null}

      {canDispatch && order.status === "PENDING_REVIEW" ? (
        <WorkOrderReviewActions
          order={{
            id: order.id,
            status: order.status,
            version: order.version,
            reviewNote: order.reviewNote,
          }}
        />
      ) : null}

      <div className="repair-grid">
        <section className="repair-section" data-testid="detail-overview">
          <h3>工单概览与创建信息</h3>
          <dl className="repair-kv">
            <div><dt>工单编号</dt><dd>{order.orderNo}</dd></div>
            <div><dt>工单类型</dt><dd>{WORK_ORDER_TYPE_LABELS[order.orderType]}</dd></div>
            <div><dt>当前状态</dt><dd>{WORK_ORDER_STATUS_LABELS[order.status]}</dd></div>
            <div><dt>创建方式</dt><dd>{WORK_ORDER_SOURCE_LABELS[order.source]}</dd></div>
            <div><dt>优先级</dt><dd>{WORK_ORDER_PRIORITY_LABELS[order.priority]}</dd></div>
            <div><dt>创建人类型</dt><dd>{order.creatorType === "CUSTOMER" ? "客户自助" : "内部用户"}</dd></div>
            <div>
              <dt>创建人</dt>
              <dd>{displayText(order.creatorNameSnapshot)}</dd>
            </div>
            <div><dt>创建人账号</dt><dd>{creatorAccountText(order)}</dd></div>
            <div><dt>创建时间</dt><dd>{formatDateTime(order.createdAt)}</dd></div>
            <div><dt>最近更新时间</dt><dd>{formatDateTime(order.updatedAt)}</dd></div>
            <div><dt>工单版本</dt><dd>{order.version}</dd></div>
            <div>
              <dt>原工单</dt>
              <dd>
                {order.previousOrder
                  ? <Link href={`/admin/work-orders/${order.previousOrder.id}`}>{order.previousOrder.orderNo}</Link>
                  : NOT_APPLICABLE_TEXT}
              </dd>
            </div>
          </dl>
        </section>

        <section className="repair-section" data-testid="detail-dispatch">
          <h3>负责人、派单与履约</h3>
          <dl className="repair-kv">
            <div><dt>负责人</dt><dd>{assigneeText(order)}</dd></div>
            <div><dt>派单人</dt><dd>{dispatcherText(order)}</dd></div>
            <div><dt>派单时间</dt><dd>{formatDateTime(order.dispatchedAt)}</dd></div>
            <div><dt>确认人（客服）</dt><dd>{confirmerText(order)}</dd></div>
            <div><dt>确认时间</dt><dd>{confirmedAtText(order)}</dd></div>
            <div><dt>接单时间</dt><dd>{formatDateTime(order.acceptedAt)}</dd></div>
            <div><dt>到场时间</dt><dd>{formatDateTime(order.arrivedAt)}</dd></div>
            <div><dt>提交验收时间</dt><dd>{formatDateTime(order.submittedReviewAt)}</dd></div>
            <div><dt>验收人</dt><dd>{personOrEmpty(order.reviewer)}</dd></div>
            <div><dt>验收时间</dt><dd>{formatDateTime(order.reviewedAt)}</dd></div>
            <div><dt>完成时间</dt><dd>{formatDateTime(order.completedAt)}</dd></div>
            <div><dt>取消类型</dt><dd>{cancelTypeText(order)}</dd></div>
            <div className="repair-kv-wide"><dt>验收备注</dt><dd>{displayText(order.reviewNote)}</dd></div>
            <div className="repair-kv-wide"><dt>取消原因</dt><dd>{cancelReasonText(order)}</dd></div>
          </dl>
        </section>

        <section className="repair-section" data-testid="detail-contact-device">
          <h3>客户、门店与设备快照</h3>
          <dl className="repair-kv">
            <div><dt>客户</dt><dd>{customerText(order)}</dd></div>
            <div><dt>门店</dt><dd>{storeText(order)}</dd></div>
            <div><dt>门店名称（工单快照）</dt><dd>{displayText(order.storeNameInput)}</dd></div>
            <div><dt>联系人</dt><dd>{displayText(order.contactName)}</dd></div>
            <div><dt>联系方式</dt><dd>{displayText(order.contactPhone)}</dd></div>
            <div><dt>设备档案</dt><dd>{deviceText(order)}</dd></div>
            <div><dt>设备 SN（工单快照）</dt><dd>{displayText(order.serialNoSnapshot)}</dd></div>
            <div><dt>档案 SN</dt><dd>{order.device ? order.device.serialNo : EMPTY_FIELD_TEXT}</dd></div>
            <div><dt>产品系列（工单快照）</dt><dd>{displayText(order.productSeries)}</dd></div>
            <div><dt>产品型号（工单快照）</dt><dd>{displayText(order.productModel)}</dd></div>
            <div><dt>设备品牌</dt><dd>{order.device ? displayText(order.device.brand) : EMPTY_FIELD_TEXT}</dd></div>
            <div><dt>档案产品系列</dt><dd>{order.device ? displayText(order.device.productSeries) : EMPTY_FIELD_TEXT}</dd></div>
            <div className="repair-kv-wide"><dt>服务地址</dt><dd>{displayText(order.serviceAddress)}</dd></div>
          </dl>
        </section>

        <section className="repair-section" data-testid="detail-service">
          <h3>服务、类型与费用信息</h3>
          <dl className="repair-kv">
            <div><dt>服务类型</dt><dd>{detailServiceTypeText(order.orderType, order.serviceType)}</dd></div>
            <div><dt>处理方式</dt><dd>{detailHandlingMethodText(order.handlingMethod)}</dd></div>
            <div><dt>约定费用</dt><dd>{detailFeeText(order.orderType, order.feeAmount)}</dd></div>
            <div><dt>期望上门时间</dt><dd>{formatDateTime(order.expectedVisitAt)}</dd></div>
            <div className="repair-kv-wide">
              <dt>{WORK_ORDER_TASK_LABELS[order.orderType]}</dt>
              <dd>{displayText(order.faultDescription)}</dd>
            </div>
          </dl>
        </section>
      </div>

      <section className="repair-section" data-testid="detail-attachments">
        <h3>附件</h3>
        {order.attachments.length === 0 ? (
          <p className="repair-empty-hint">暂无附件</p>
        ) : (
          <div className="table-scroll">
            <table className="user-table history-table">
              <thead>
                <tr>
                  <th>原始文件名</th>
                  <th>类别</th>
                  <th>MIME 类型</th>
                  <th>大小</th>
                  <th>上传人</th>
                  <th>上传时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {order.attachments.map((attachment) => (
                  <tr key={attachment.id}>
                    <td>{attachment.originalName}</td>
                    <td>{ATTACHMENT_CATEGORY_LABELS[attachment.category] ?? attachment.category}</td>
                    <td>{attachment.mimeType}</td>
                    <td>{formatFileSize(attachment.sizeBytes)}</td>
                    <td>{attachment.uploader ? personText(attachment.uploader) : "客户自助"}</td>
                    <td>{formatDateTime(attachment.createdAt)}</td>
                    <td>
                      <a
                        href={`/api/v1/work-orders/${order.id}/attachments/${attachment.id}/content`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        查看附件
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <div className="repair-grid">
        <section className="repair-section" data-testid="detail-service-records">
          <h3>服务记录</h3>
          {order.serviceRecord ? (
            <dl className="repair-kv">
              <div>
                <dt>服务结果</dt>
                <dd>{serviceResultLabel(order.orderType, order.serviceRecord.result)}</dd>
              </div>
              <div>
                <dt>登记维修人员</dt>
                <dd>{order.serviceRecord.technician ? personText(order.serviceRecord.technician) : EMPTY_FIELD_TEXT}</dd>
              </div>
              <div><dt>开始时间</dt><dd>{formatDateTime(order.serviceRecord.startedAt)}</dd></div>
              <div><dt>提交验收时间</dt><dd>{formatDateTime(order.serviceRecord.submittedAt)}</dd></div>
              <div><dt>最后更新时间</dt><dd>{formatDateTime(order.serviceRecord.updatedAt)}</dd></div>
              {order.orderType === "REPAIR" ? (
                <>
                  <div className="repair-kv-wide">
                    <dt>实际故障</dt>
                    <dd>{displayText(order.serviceRecord.actualFault)}</dd>
                  </div>
                  <div className="repair-kv-wide">
                    <dt>解决方案</dt>
                    <dd>{displayText(order.serviceRecord.solution)}</dd>
                  </div>
                </>
              ) : null}
              <div className="repair-kv-wide">
                <dt>{serviceRecordNotesLabel(order.orderType, order.serviceRecord.result)}</dt>
                <dd>{displayText(order.serviceRecord.notes)}</dd>
              </div>
            </dl>
          ) : (
            <p className="repair-empty-hint">暂无服务记录</p>
          )}
        </section>
        <section className="repair-section" data-testid="detail-parts">
          <h3>配件消耗</h3>
          <p className="repair-empty-hint">暂无配件消耗</p>
        </section>
      </div>

      <section className="repair-section" data-testid="detail-history">
        <h3>状态历史</h3>
        {order.events.length === 0 ? (
          <p className="repair-empty-hint">暂无状态历史</p>
        ) : (
          <div className="table-scroll">
            <table className="user-table history-table">
              <thead>
                <tr>
                  <th>序号</th>
                  <th>时间</th>
                  <th>操作</th>
                  <th>状态变化</th>
                  <th>负责人变化</th>
                  <th>操作人</th>
                  <th>原因 / 说明</th>
                </tr>
              </thead>
              <tbody>
                {order.events.map((event, index) => (
                  <tr key={event.id} data-testid={`history-event-${index + 1}`}>
                    <td>{index + 1}</td>
                    <td>{formatDateTime(event.createdAt)}</td>
                    <td>{workOrderEventActionLabel(event.action)}</td>
                    <td>{statusChangeText(event)}</td>
                    <td>{assigneeChangeText(event)}</td>
                    <td>{actorText(event)}</td>
                    <td>{displayText(event.reason)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

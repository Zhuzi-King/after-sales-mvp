import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import { assertPermission, type PolicyUser } from "../auth/permissions";
import { assertWorkOrderReadAccess } from "./access";
import type {
  HandlingMethodCode,
  ServiceTypeCode,
  WorkOrderCancelTypeCode,
  WorkOrderPriorityCode,
  WorkOrderSourceCode,
  WorkOrderStatus,
} from "./constants";
import type {
  WorkOrderDetail,
  WorkOrderDetailAttachment,
  WorkOrderDetailCustomer,
  WorkOrderDetailDevice,
  WorkOrderDetailEvent,
  WorkOrderDetailPerson,
  WorkOrderDetailServiceRecord,
  WorkOrderDetailStore,
  WorkOrderDetailTypeCode,
} from "./detail";
import type { ServiceResultCode } from "./service-record";

const detailUserSelect = {
  id: true,
  name: true,
  username: true,
  role: true,
  workerType: true,
  status: true,
} as const satisfies Prisma.UserSelect;

const detailInclude = {
  creator: { select: detailUserSelect },
  customer: {
    select: {
      id: true,
      customerCode: true,
      name: true,
      status: true,
    },
  },
  store: {
    select: {
      id: true,
      storeCode: true,
      name: true,
      address: true,
      status: true,
    },
  },
  device: {
    select: {
      id: true,
      deviceCode: true,
      serialNo: true,
      brand: true,
      productSeries: true,
      model: true,
      status: true,
    },
  },
  assignee: { select: detailUserSelect },
  dispatcher: { select: detailUserSelect },
  confirmer: { select: detailUserSelect },
  reviewer: { select: detailUserSelect },
  previousOrder: { select: { id: true, orderNo: true } },
  serviceRecord: {
    select: {
      id: true,
      technicianId: true,
      technician: { select: detailUserSelect },
      result: true,
      actualFault: true,
      solution: true,
      notes: true,
      startedAt: true,
      submittedAt: true,
      createdAt: true,
      updatedAt: true,
    },
  },
  attachments: {
    select: {
      id: true,
      category: true,
      originalName: true,
      mimeType: true,
      sizeBytes: true,
      uploadedBy: true,
      uploader: { select: detailUserSelect },
      createdAt: true,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
  events: {
    select: {
      id: true,
      action: true,
      fromStatus: true,
      toStatus: true,
      fromAssigneeId: true,
      fromAssignee: { select: detailUserSelect },
      toAssigneeId: true,
      toAssignee: { select: detailUserSelect },
      actorId: true,
      actorNameSnapshot: true,
      actor: { select: detailUserSelect },
      reason: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  },
} as const satisfies Prisma.WorkOrderInclude;

type WorkOrderDetailRow = Prisma.WorkOrderGetPayload<{
  include: typeof detailInclude;
}>;

function toPerson(person: WorkOrderDetailRow["creator"]): WorkOrderDetailPerson | null {
  if (!person) return null;
  return {
    id: person.id,
    name: person.name,
    username: person.username,
    role: person.role,
    workerType: person.workerType,
    status: person.status,
  };
}

function toCustomer(customer: WorkOrderDetailRow["customer"]): WorkOrderDetailCustomer | null {
  if (!customer) return null;
  return {
    id: customer.id,
    customerCode: customer.customerCode,
    name: customer.name,
    status: customer.status,
  };
}

function toStore(store: WorkOrderDetailRow["store"]): WorkOrderDetailStore | null {
  if (!store) return null;
  return {
    id: store.id,
    storeCode: store.storeCode,
    name: store.name,
    address: store.address,
    status: store.status,
  };
}

function toDevice(device: WorkOrderDetailRow["device"]): WorkOrderDetailDevice | null {
  if (!device) return null;
  return {
    id: device.id,
    deviceCode: device.deviceCode,
    serialNo: device.serialNo,
    brand: device.brand,
    productSeries: device.productSeries,
    model: device.model,
    status: device.status,
  };
}

function toAttachment(
  attachment: WorkOrderDetailRow["attachments"][number],
): WorkOrderDetailAttachment {
  return {
    id: attachment.id,
    category: attachment.category,
    originalName: attachment.originalName,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
    uploadedBy: attachment.uploadedBy,
    uploader: toPerson(attachment.uploader),
    createdAt: attachment.createdAt.toISOString(),
  };
}

function toServiceRecord(
  record: WorkOrderDetailRow["serviceRecord"],
): WorkOrderDetailServiceRecord | null {
  if (!record) return null;
  return {
    id: record.id,
    technicianId: record.technicianId,
    technician: toPerson(record.technician),
    result: record.result as ServiceResultCode,
    actualFault: record.actualFault,
    solution: record.solution,
    notes: record.notes,
    startedAt: record.startedAt.toISOString(),
    submittedAt: record.submittedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString(),
  };
}

function toEvent(event: WorkOrderDetailRow["events"][number]): WorkOrderDetailEvent {
  return {
    id: event.id,
    action: event.action,
    fromStatus: event.fromStatus as WorkOrderStatus | null,
    toStatus: event.toStatus as WorkOrderStatus | null,
    fromAssigneeId: event.fromAssigneeId,
    fromAssignee: toPerson(event.fromAssignee),
    toAssigneeId: event.toAssigneeId,
    toAssignee: toPerson(event.toAssignee),
    actorId: event.actorId,
    actorNameSnapshot: event.actorNameSnapshot,
    actor: toPerson(event.actor),
    reason: event.reason,
    createdAt: event.createdAt.toISOString(),
  };
}

function toWorkOrderDetail(order: WorkOrderDetailRow): WorkOrderDetail {
  return {
    id: order.id,
    orderNo: order.orderNo,
    orderType: order.orderType as WorkOrderDetailTypeCode,
    source: order.source as WorkOrderSourceCode,
    status: order.status as WorkOrderStatus,
    priority: order.priority as WorkOrderPriorityCode,
    version: order.version,
    creatorType: order.creatorType,
    createdBy: order.createdBy,
    creatorNameSnapshot: order.creatorNameSnapshot,
    creator: toPerson(order.creator),
    customerId: order.customerId,
    customer: toCustomer(order.customer),
    storeId: order.storeId,
    store: toStore(order.store),
    deviceId: order.deviceId,
    device: toDevice(order.device),
    storeNameInput: order.storeNameInput,
    serialNoSnapshot: order.serialNoSnapshot,
    productSeries: order.productSeries,
    productModel: order.productModel,
    contactName: order.contactName,
    contactPhone: order.contactPhone,
    serviceAddress: order.serviceAddress,
    faultDescription: order.faultDescription,
    expectedVisitAt: order.expectedVisitAt?.toISOString() ?? null,
    serviceType: order.serviceType as ServiceTypeCode | null,
    handlingMethod: order.handlingMethod as HandlingMethodCode | null,
    feeAmount: order.feeAmount?.toFixed(2) ?? null,
    assigneeId: order.assigneeId,
    assignee: toPerson(order.assignee),
    dispatchedBy: order.dispatchedBy,
    dispatcher: toPerson(order.dispatcher),
    dispatchedAt: order.dispatchedAt?.toISOString() ?? null,
    confirmedBy: order.confirmedBy,
    confirmer: toPerson(order.confirmer),
    confirmedAt: order.confirmedAt?.toISOString() ?? null,
    acceptedAt: order.acceptedAt?.toISOString() ?? null,
    arrivedAt: order.arrivedAt?.toISOString() ?? null,
    submittedReviewAt: order.submittedReviewAt?.toISOString() ?? null,
    reviewedBy: order.reviewedBy,
    reviewer: toPerson(order.reviewer),
    reviewedAt: order.reviewedAt?.toISOString() ?? null,
    reviewNote: order.reviewNote,
    completedAt: order.completedAt?.toISOString() ?? null,
    cancelType: order.cancelType as WorkOrderCancelTypeCode | null,
    cancelReason: order.cancelReason,
    previousOrderId: order.previousOrderId,
    previousOrder: order.previousOrder
      ? { id: order.previousOrder.id, orderNo: order.previousOrder.orderNo }
      : null,
    serviceRecord: toServiceRecord(order.serviceRecord),
    attachments: order.attachments.map(toAttachment),
    events: order.events.map(toEvent),
    createdAt: order.createdAt.toISOString(),
    updatedAt: order.updatedAt.toISOString(),
  };
}

export async function getWorkOrderDetail(
  user: PolicyUser,
  workOrderId: string,
): Promise<WorkOrderDetail> {
  assertPermission(user, "work-orders:read");
  const id = z.uuid().parse(workOrderId);
  const order = await getPrismaClient().workOrder.findUnique({
    where: { id },
    include: detailInclude,
  });
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");

  const previousAssigneeIds = [...new Set(
    order.events
      .map((event) => event.toAssigneeId)
      .filter((assigneeId): assigneeId is string => assigneeId !== null),
  )];
  assertWorkOrderReadAccess(user, {
    assigneeId: order.assigneeId,
    previousAssigneeIds,
    status: order.status as WorkOrderStatus,
  });

  return toWorkOrderDetail(order);
}

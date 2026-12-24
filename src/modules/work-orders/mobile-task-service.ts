import type { Prisma } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import { assertPermission, type PolicyUser } from "../auth/permissions";
import type { WorkOrderPriorityCode, WorkOrderStatus } from "./constants";
import type { WorkOrderTypeCode } from "./list";
import {
  isActiveCurrentTask,
  isRejectedMobileTask,
  type MobileTaskBoard,
  type MobileTaskCounts,
  type MobileTaskItem,
  type MobileTaskViewKey,
} from "./mobile-tasks";

const mobileTaskSelect = {
  id: true,
  orderNo: true,
  orderType: true,
  status: true,
  priority: true,
  serialNoSnapshot: true,
  productSeries: true,
  productModel: true,
  storeNameInput: true,
  serviceAddress: true,
  contactName: true,
  contactPhone: true,
  faultDescription: true,
  expectedVisitAt: true,
  acceptedAt: true,
  arrivedAt: true,
  completedAt: true,
  cancelReason: true,
  reviewNote: true,
  assigneeId: true,
  assignee: { select: { name: true } },
  createdAt: true,
  updatedAt: true,
} as const satisfies Prisma.WorkOrderSelect;

type MobileTaskRow = Prisma.WorkOrderGetPayload<{ select: typeof mobileTaskSelect }>;

function assertMobileTaskViewer(user: PolicyUser) {
  assertPermission(user, "work-orders:read");
  if (user.role !== "TECHNICIAN") {
    throw new ApiError(403, "FORBIDDEN", "仅维修人员可以访问移动任务列表");
  }
}

function toMobileTaskItem(order: MobileTaskRow, userId: string): MobileTaskItem {
  const status = order.status as WorkOrderStatus;
  const access = order.assigneeId === userId ? "CURRENT_ASSIGNEE" : "FORMER_ASSIGNEE";
  const rejected = isRejectedMobileTask({ status, reviewNote: order.reviewNote });
  return {
    id: order.id,
    orderNo: order.orderNo,
    orderType: order.orderType as WorkOrderTypeCode,
    status,
    priority: order.priority as WorkOrderPriorityCode,
    serialNoSnapshot: order.serialNoSnapshot,
    productSeries: order.productSeries,
    productModel: order.productModel,
    storeNameInput: order.storeNameInput,
    serviceAddress: order.serviceAddress,
    contactName: order.contactName,
    contactPhone: order.contactPhone,
    faultDescription: order.faultDescription,
    expectedVisitAt: order.expectedVisitAt?.toISOString() ?? null,
    acceptedAt: order.acceptedAt?.toISOString() ?? null,
    arrivedAt: order.arrivedAt?.toISOString() ?? null,
    completedAt: order.completedAt?.toISOString() ?? null,
    cancelReason: order.cancelReason,
    assigneeName: order.assignee?.name ?? null,
    access,
    isReadOnly: access === "FORMER_ASSIGNEE" || !isActiveCurrentTask({ status, access }),
    isRejected: rejected,
    rejectReason: rejected ? order.reviewNote : null,
    updatedAt: order.updatedAt.toISOString(),
    createdAt: order.createdAt.toISOString(),
  };
}

function matchesBucket(item: MobileTaskItem, bucket: Exclude<MobileTaskViewKey, "all">) {
  if (bucket === "accept") return item.status === "PENDING_ACCEPT";
  if (bucket === "visit") return item.status === "PENDING_VISIT";
  if (bucket === "service") return item.status === "IN_SERVICE" && !item.isRejected;
  if (bucket === "rejected") return item.status === "IN_SERVICE" && item.isRejected;
  return false;
}

export async function getMobileTaskBoard(
  user: PolicyUser,
  view: MobileTaskViewKey = "all",
): Promise<MobileTaskBoard> {
  assertMobileTaskViewer(user);
  const orders = await getPrismaClient().workOrder.findMany({
    where: {
      OR: [
        { assigneeId: user.id },
        { events: { some: { toAssigneeId: user.id } } },
      ],
    },
    select: mobileTaskSelect,
    orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
  });
  const items = orders.map((order) => toMobileTaskItem(order, user.id));
  const currentAll = items.filter((item) => isActiveCurrentTask(item));
  const historyAll = items.filter((item) => !isActiveCurrentTask(item));
  const counts: MobileTaskCounts = {
    active: currentAll.length,
    history: historyAll.length,
    accept: currentAll.filter((item) => matchesBucket(item, "accept")).length,
    visit: currentAll.filter((item) => matchesBucket(item, "visit")).length,
    service: currentAll.filter((item) => matchesBucket(item, "service")).length,
    rejected: currentAll.filter((item) => matchesBucket(item, "rejected")).length,
    pendingReview: currentAll.filter((item) => item.status === "PENDING_REVIEW").length,
  };

  if (view === "all") {
    return {
      view,
      counts,
      currentTasks: currentAll,
      historyTasks: historyAll,
    };
  }
  return {
    view,
    counts,
    currentTasks: currentAll.filter((item) => matchesBucket(item, view)),
    historyTasks: [],
  };
}

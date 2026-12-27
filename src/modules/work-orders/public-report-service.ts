import type { Prisma } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import { getPublicUploadConfig } from "../attachments/public-upload-config";
import { hashUploadToken } from "../attachments/public-upload-security";
import {
  notifyServiceDesk,
  workOrderNotificationTypeLabel,
} from "../notifications/work-order-notifications";
import {
  assertWorkOrderIdempotencyOwnership,
  findWorkOrderByIdempotencyKey,
  lockWorkOrderIdempotency,
} from "./idempotency";
import { generateWorkOrderNo } from "./order-number";
import {
  normalizeSerialNoForMatch,
  parsePublicReportSubmission,
  toExpectedVisitAtDate,
} from "./public-report";

const CUSTOMER_SUBMITTER_NAME = "客户自助";
const MAX_ORDER_NO_ATTEMPTS = 3;

export type CreatePublicRepairOrderResult = {
  workOrderId: string;
  orderNo: string;
  created: boolean;
};

function uniqueViolationTarget(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error) || error.code !== "P2002") {
    return null;
  }
  const meta = (error as { meta?: unknown }).meta;
  return JSON.stringify(meta ?? "").toLowerCase();
}

async function findExistingOrder(idempotencyKey: string) {
  const existing = await findWorkOrderByIdempotencyKey(getPrismaClient(), idempotencyKey);
  if (!existing) return null;
  assertWorkOrderIdempotencyOwnership(existing, { source: "CUSTOMER_QR", createdBy: null });
  return { workOrderId: existing.id, orderNo: existing.orderNo, created: false };
}

async function createOrderOnce(
  tx: Prisma.TransactionClient,
  data: ReturnType<typeof parsePublicReportSubmission>,
  orderNo: string,
  now: Date,
): Promise<CreatePublicRepairOrderResult> {
  await lockWorkOrderIdempotency(tx, data.idempotencyKey);

  const existing = await findWorkOrderByIdempotencyKey(tx, data.idempotencyKey);
  if (existing) {
    assertWorkOrderIdempotencyOwnership(existing, { source: "CUSTOMER_QR", createdBy: null });
    return { workOrderId: existing.id, orderNo: existing.orderNo, created: false };
  }

  const config = getPublicUploadConfig();
  if (data.uploadTokens.length > config.maxFiles) {
    throw new ApiError(400, "TOO_MANY_FILES", `一次最多提交 ${config.maxFiles} 张照片`);
  }

  const tokenHashes = data.uploadTokens.map(hashUploadToken);
  const stagedUploads = tokenHashes.length > 0
    ? await tx.publicAttachmentUpload.findMany({
      where: { tokenHash: { in: tokenHashes } },
      select: {
        id: true,
        tokenHash: true,
        storageKey: true,
        originalName: true,
        mimeType: true,
        sizeBytes: true,
        status: true,
        expiresAt: true,
      },
    })
    : [];
  if (stagedUploads.length !== tokenHashes.length) {
    throw new ApiError(400, "INVALID_UPLOAD_TOKEN", "部分照片上传凭据无效或已过期，请重新上传照片");
  }

  const uploadByTokenHash = new Map(stagedUploads.map((upload) => [upload.tokenHash, upload]));
  const orderedUploads = tokenHashes.map((hash) => uploadByTokenHash.get(hash));
  if (orderedUploads.some((upload) => !upload || upload.status !== "STAGED" || upload.expiresAt.getTime() <= now.getTime())) {
    throw new ApiError(400, "INVALID_UPLOAD_TOKEN", "部分照片上传凭据无效或已过期，请重新上传照片");
  }
  const uploads = orderedUploads.filter((upload): upload is NonNullable<typeof upload> => upload !== undefined);

  const normalizedSerialNo = normalizeSerialNoForMatch(data.serialNo);
  const matchedDevice = await tx.device.findFirst({
    where: { serialNo: normalizedSerialNo, status: "ACTIVE" },
    select: {
      id: true,
      storeId: true,
      productSeries: true,
      model: true,
      store: { select: { customerId: true } },
    },
  });

  const workOrder = await tx.workOrder.create({
    data: {
      orderNo,
      orderType: data.orderType,
      source: data.source,
      idempotencyKey: data.idempotencyKey,
      creatorType: "CUSTOMER",
      createdBy: null,
      creatorNameSnapshot: CUSTOMER_SUBMITTER_NAME,
      customerId: matchedDevice?.store.customerId ?? null,
      storeId: matchedDevice?.storeId ?? null,
      deviceId: matchedDevice?.id ?? null,
      storeNameInput: data.storeName,
      serialNoSnapshot: data.serialNo,
      productSeries: matchedDevice ? matchedDevice.productSeries : data.productSeries,
      productModel: matchedDevice ? matchedDevice.model : null,
      status: "PENDING_CONFIRM",
      contactName: data.contactName,
      contactPhone: data.contactPhone,
      serviceAddress: data.serviceAddress,
      faultDescription: data.faultDescription,
      priority: "NORMAL",
      expectedVisitAt: toExpectedVisitAtDate(data.expectedVisitAt),
      version: 0,
      createdAt: now,
      updatedAt: now,
    },
    select: { id: true, orderNo: true },
  });

  if (uploads.length > 0) {
    const consumed = await tx.publicAttachmentUpload.updateMany({
      where: {
        id: { in: uploads.map((upload) => upload.id) },
        status: "STAGED",
        expiresAt: { gt: now },
      },
      data: { status: "CONSUMED", consumedAt: now },
    });
    if (consumed.count !== uploads.length) {
      throw new ApiError(409, "UPLOAD_TOKEN_ALREADY_USED", "照片上传凭据已失效，请重新上传照片");
    }
    await tx.attachment.createMany({
      data: uploads.map((upload) => ({
        workOrderId: workOrder.id,
        partId: null,
        category: "REPORT" as const,
        storageKey: upload.storageKey,
        originalName: upload.originalName,
        mimeType: upload.mimeType,
        sizeBytes: upload.sizeBytes,
        uploadedBy: null,
        createdAt: now,
      })),
    });
  }

  await tx.workOrderEvent.create({
    data: {
      workOrderId: workOrder.id,
      action: "CUSTOMER_SUBMIT",
      fromStatus: null,
      toStatus: "PENDING_CONFIRM",
      fromAssigneeId: null,
      toAssigneeId: null,
      actorId: null,
      actorNameSnapshot: CUSTOMER_SUBMITTER_NAME,
      reason: null,
      createdAt: now,
    },
  });

  await notifyServiceDesk(tx, {
    workOrderId: workOrder.id,
    title: "新报修待确认",
    content: `${workOrder.orderNo}：${workOrderNotificationTypeLabel(data.orderType)}，门店 ${data.storeName}（设备 SN ${data.serialNo}），请及时确认`,
    createdAt: now,
  });

  return { workOrderId: workOrder.id, orderNo: workOrder.orderNo, created: true };
}

export async function createPublicRepairOrder(
  input: unknown,
  now = new Date(),
): Promise<CreatePublicRepairOrderResult> {
  const data = parsePublicReportSubmission(input);
  const prisma = getPrismaClient();

  for (let attempt = 0; attempt < MAX_ORDER_NO_ATTEMPTS; attempt += 1) {
    const orderNo = generateWorkOrderNo(now);
    try {
      return await prisma.$transaction((tx) => createOrderOnce(tx, data, orderNo, now));
    } catch (error) {
      const target = uniqueViolationTarget(error);
      if (target?.includes("order_no") || target?.includes("orderno")) continue;
      if (target?.includes("idempotency_key") || target?.includes("idempotencykey")) {
        const existing = await findExistingOrder(data.idempotencyKey);
        if (existing) return existing;
      }
      throw error;
    }
  }

  throw new Error("Failed to generate a unique work order number");
}

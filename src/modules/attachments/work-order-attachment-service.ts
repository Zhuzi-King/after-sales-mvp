import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { logger } from "../../lib/logger";
import { getPrismaClient } from "../../lib/prisma";
import { deletePrivateObject, fetchPrivateObjectWithSignedUrl, putPrivateObject } from "../../lib/storage";
import { assertPermission, type PolicyUser } from "../auth/permissions";
import { assertWorkOrderOperation, assertWorkOrderReadAccess } from "../work-orders/access";
import type { WorkOrderStatus } from "../work-orders/constants";
import type { WorkOrderDetailAttachment } from "../work-orders/detail";
import { detectSupportedImageType } from "./image-type";
import { formatBytes, validatePublicPhotoSelection } from "./public-upload";
import { sanitizeOriginalName } from "./public-upload-security";
import { enforceUploadRateLimitByKey } from "./public-upload-service";
import {
  buildWorkOrderAttachmentStorageKey,
  getWorkOrderAttachmentConfig,
  WORK_ORDER_ATTACHMENT_SIGNED_URL_TTL_SECONDS,
  workOrderAttachmentUploadRateKey,
} from "./work-order-attachments";

const attachmentSelect = {
  id: true,
  category: true,
  originalName: true,
  mimeType: true,
  sizeBytes: true,
  uploadedBy: true,
  uploader: {
    select: {
      id: true,
      name: true,
      username: true,
      role: true,
      workerType: true,
      status: true,
    },
  },
  createdAt: true,
} as const satisfies Prisma.AttachmentSelect;

type AttachmentRow = Prisma.AttachmentGetPayload<{ select: typeof attachmentSelect }>;

function toAttachment(row: AttachmentRow): WorkOrderDetailAttachment {
  return {
    id: row.id,
    category: row.category,
    originalName: row.originalName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    uploadedBy: row.uploadedBy,
    uploader: row.uploader ? { ...row.uploader } : null,
    createdAt: row.createdAt.toISOString(),
  };
}

function errorCode(error: unknown) {
  if (typeof error !== "object" || error === null || !("code" in error)) return null;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
}

function errorMetaText(error: unknown) {
  if (typeof error !== "object" || error === null || !("meta" in error)) return "";
  return JSON.stringify((error as { meta?: unknown }).meta ?? "").toLowerCase();
}

async function cleanupStoredObject(storageKey: string) {
  try {
    await deletePrivateObject(storageKey);
  } catch (cleanupError) {
    logger.error({ err: cleanupError }, "failed to clean up work order attachment object");
  }
}

export type UploadWorkOrderAttachmentInput = {
  file: File;
  idempotencyKey: string;
};

export type UploadWorkOrderAttachmentResult = {
  attachment: WorkOrderDetailAttachment;
  created: boolean;
};

export async function uploadWorkOrderServiceAttachment(
  actor: PolicyUser,
  workOrderId: string,
  input: UploadWorkOrderAttachmentInput,
  now = new Date(),
): Promise<UploadWorkOrderAttachmentResult> {
  assertPermission(actor, "work-orders:operate");
  const id = z.uuid().parse(workOrderId);
  const uploadKey = z.uuid().parse(input.idempotencyKey);
  const config = getWorkOrderAttachmentConfig();
  await enforceUploadRateLimitByKey(
    workOrderAttachmentUploadRateKey(actor.id),
    config,
    "附件上传",
    now,
  );

  const originalName = sanitizeOriginalName(input.file.name);
  const prisma = getPrismaClient();

  const findExisting = () => prisma.attachment.findFirst({
    where: { workOrderId: id, uploadedBy: actor.id, uploadKey },
    select: attachmentSelect,
  });

  const existing = await findExisting();
  if (existing) {
    if (existing.originalName !== originalName || existing.sizeBytes !== input.file.size) {
      throw new ApiError(409, "IDEMPOTENCY_KEY_CONFLICT", "附件上传幂等键已用于其他文件，请重新选择照片");
    }
    return { attachment: toAttachment(existing), created: false };
  }

  const order = await prisma.workOrder.findUnique({
    where: { id },
    include: { events: { select: { toAssigneeId: true } } },
  });
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  const previousAssigneeIds = order.events
    .map((event) => event.toAssigneeId)
    .filter((assigneeId): assigneeId is string => Boolean(assigneeId));
  assertWorkOrderOperation(actor, {
    assigneeId: order.assigneeId,
    previousAssigneeIds,
    status: order.status as WorkOrderStatus,
  }, ["IN_SERVICE"]);

  const selectionError = validatePublicPhotoSelection(
    [{ name: originalName, size: input.file.size }],
    { maxFiles: 1, maxFileBytes: config.maxFileBytes },
  );
  if (selectionError) {
    if (input.file.size <= 0) throw new ApiError(400, "EMPTY_FILE", "照片内容为空");
    throw new ApiError(413, "FILE_TOO_LARGE", `单张照片超过 ${formatBytes(config.maxFileBytes)} 的限制`);
  }
  const bytes = new Uint8Array(await input.file.arrayBuffer());
  if (bytes.byteLength === 0) throw new ApiError(400, "EMPTY_FILE", "照片内容为空");
  if (bytes.byteLength > config.maxFileBytes) {
    throw new ApiError(413, "FILE_TOO_LARGE", `单张照片超过 ${formatBytes(config.maxFileBytes)} 的限制`);
  }
  const detected = detectSupportedImageType(bytes);
  if (!detected) {
    throw new ApiError(400, "UNSUPPORTED_FILE_TYPE", "文件不是有效的 JPEG、PNG 或 WebP 图片");
  }

  const attachmentId = randomUUID();
  const storageKey = buildWorkOrderAttachmentStorageKey(id, attachmentId, detected.extension, now);
  await putPrivateObject({ key: storageKey, body: bytes, contentType: detected.mimeType });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const created = await prisma.$transaction(async (tx) => {
        const count = await tx.attachment.count({ where: { workOrderId: id } });
        if (count >= config.maxPerOrder) {
          throw new ApiError(400, "TOO_MANY_ATTACHMENTS", `每张工单最多保留 ${config.maxPerOrder} 个附件`);
        }
        return tx.attachment.create({
          data: {
            id: attachmentId,
            workOrderId: id,
            partId: null,
            category: "SERVICE",
            storageKey,
            originalName,
            mimeType: detected.mimeType,
            sizeBytes: bytes.byteLength,
            uploadedBy: actor.id,
            uploadKey,
            createdAt: now,
          },
          select: attachmentSelect,
        });
      }, { isolationLevel: "Serializable" });
      return { attachment: toAttachment(created), created: true };
    } catch (error) {
      if (error instanceof ApiError) {
        await cleanupStoredObject(storageKey);
        throw error;
      }
      const code = errorCode(error);
      if (code === "P2002" && errorMetaText(error).includes("upload_key")) {
        await cleanupStoredObject(storageKey);
        const duplicate = await findExisting();
        if (duplicate) {
          if (duplicate.originalName !== originalName || duplicate.sizeBytes !== bytes.byteLength) {
            throw new ApiError(409, "IDEMPOTENCY_KEY_CONFLICT", "附件上传幂等键已用于其他文件，请重新选择照片");
          }
          return { attachment: toAttachment(duplicate), created: false };
        }
      }
      if (code === "P2034" && attempt < 2) continue;
      await cleanupStoredObject(storageKey);
      if (code === "P2034") {
        throw new ApiError(409, "CONCURRENT_UPLOAD_CONFLICT", "工单附件正在同时写入，请稍后重试");
      }
      throw error;
    }
  }
  await cleanupStoredObject(storageKey);
  throw new ApiError(409, "CONCURRENT_UPLOAD_CONFLICT", "工单附件正在同时写入，请稍后重试");
}

export async function openWorkOrderAttachment(
  actor: PolicyUser,
  workOrderId: string,
  attachmentId: string,
) {
  const workOrder = z.uuid().parse(workOrderId);
  const id = z.uuid().parse(attachmentId);
  const prisma = getPrismaClient();
  const order = await prisma.workOrder.findUnique({
    where: { id: workOrder },
    include: { events: { select: { toAssigneeId: true } } },
  });
  if (!order) throw new ApiError(404, "WORK_ORDER_NOT_FOUND", "工单不存在");
  const previousAssigneeIds = order.events
    .map((event) => event.toAssigneeId)
    .filter((assigneeId): assigneeId is string => Boolean(assigneeId));
  const access = assertWorkOrderReadAccess(actor, {
    assigneeId: order.assigneeId,
    previousAssigneeIds,
    status: order.status as WorkOrderStatus,
  });
  if (access === "PART_SUMMARY") {
    throw new ApiError(403, "FORBIDDEN", "当前角色无权查看工单附件");
  }

  const attachment = await prisma.attachment.findFirst({
    where: { id, workOrderId: workOrder, partId: null },
    select: { id: true, originalName: true, mimeType: true, sizeBytes: true, storageKey: true },
  });
  if (!attachment) throw new ApiError(404, "ATTACHMENT_NOT_FOUND", "附件不存在");

  try {
    const upstream = await fetchPrivateObjectWithSignedUrl(
      attachment.storageKey,
      WORK_ORDER_ATTACHMENT_SIGNED_URL_TTL_SECONDS,
    );
    if (!upstream.body) throw new Error("Private object response has no body");
    return {
      attachment: {
        id: attachment.id,
        originalName: attachment.originalName,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
      },
      body: upstream.body,
    };
  } catch (error) {
    logger.error({ err: error, attachmentId: attachment.id }, "failed to read work order attachment");
    throw new ApiError(502, "ATTACHMENT_STORAGE_UNAVAILABLE", "附件暂时无法读取，请稍后重试");
  }
}

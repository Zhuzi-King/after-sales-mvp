import { createHash } from "node:crypto";
import { getPublicUploadConfig } from "./public-upload-config";

export const WORK_ORDER_ATTACHMENT_MAX_PER_ORDER = 10;
export const WORK_ORDER_ATTACHMENT_SIGNED_URL_TTL_SECONDS = 60;

export type WorkOrderAttachmentConfig = {
  maxPerOrder: number;
  maxFileBytes: number;
  maxRequestBytes: number;
  rateWindowMs: number;
  rateMaxRequests: number;
};

export function getWorkOrderAttachmentConfig(): WorkOrderAttachmentConfig {
  const publicConfig = getPublicUploadConfig();
  return {
    maxPerOrder: WORK_ORDER_ATTACHMENT_MAX_PER_ORDER,
    maxFileBytes: publicConfig.maxFileBytes,
    maxRequestBytes: publicConfig.maxRequestBytes,
    rateWindowMs: publicConfig.rateWindowMs,
    rateMaxRequests: publicConfig.rateMaxRequests,
  };
}

export function workOrderAttachmentUploadRateKey(userId: string) {
  return createHash("sha256").update(`after-sales-mvp:work-order-attachment-rate:${userId}`).digest("hex");
}

export function buildWorkOrderAttachmentStorageKey(
  workOrderId: string,
  attachmentId: string,
  extension: "jpg" | "png" | "webp",
  createdAt: Date,
) {
  const year = String(createdAt.getUTCFullYear()).padStart(4, "0");
  const month = String(createdAt.getUTCMonth() + 1).padStart(2, "0");
  return `work-orders/${workOrderId}/service/${year}/${month}/${attachmentId}.${extension}`;
}

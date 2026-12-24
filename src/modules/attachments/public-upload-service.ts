import { randomBytes, randomUUID } from "node:crypto";
import { ApiError } from "@/lib/api";
import { logger } from "@/lib/logger";
import { getPrismaClient } from "@/lib/prisma";
import { deletePrivateObject, putPrivateObject } from "@/lib/storage";
import { detectSupportedImageType, type SupportedImageType } from "./image-type";
import type { PublicUploadConfig } from "./public-upload-config";
import { formatBytes, type PublicUploadResponse } from "./public-upload";
import {
  buildStagingStorageKey,
  getClientIp,
  hashUploadToken,
  publicReportSubmissionRateKey,
  publicUploadRateKey,
  sanitizeOriginalName,
} from "./public-upload-security";

export async function enforceUploadRateLimitByKey(
  keyHash: string,
  config: Pick<PublicUploadConfig, "rateWindowMs" | "rateMaxRequests">,
  label: string,
  now: Date,
) {
  const windowCutoff = new Date(now.getTime() - config.rateWindowMs);
  const rows = await getPrismaClient().$queryRaw<Array<{ request_count: number; window_started_at: Date }>>`
    INSERT INTO public_upload_rate_limits (key_hash, window_started_at, request_count, updated_at)
    VALUES (${keyHash}, ${now}, 1, ${now})
    ON CONFLICT (key_hash) DO UPDATE SET
      request_count = CASE
        WHEN public_upload_rate_limits.window_started_at <= ${windowCutoff} THEN 1
        ELSE public_upload_rate_limits.request_count + 1
      END,
      window_started_at = CASE
        WHEN public_upload_rate_limits.window_started_at <= ${windowCutoff} THEN ${now}
        ELSE public_upload_rate_limits.window_started_at
      END,
      updated_at = ${now}
    RETURNING request_count, window_started_at
  `;
  const row = rows[0];
  if (!row) throw new Error("Public rate limit update returned no row");
  if (Number(row.request_count) > config.rateMaxRequests) {
    const retryAfterMs = Math.max(1000, row.window_started_at.getTime() + config.rateWindowMs - now.getTime());
    const retryAfterSeconds = Math.ceil(retryAfterMs / 1000);
    throw new ApiError(
      429,
      "RATE_LIMITED",
      `${label}过于频繁，请在 ${retryAfterSeconds} 秒后重试`,
      { "Retry-After": String(retryAfterSeconds) },
    );
  }
}

export async function enforcePublicUploadRateLimit(
  headers: Pick<Headers, "get">,
  config: Pick<PublicUploadConfig, "rateWindowMs" | "rateMaxRequests">,
  now = new Date(),
) {
  await enforceUploadRateLimitByKey(publicUploadRateKey(getClientIp(headers)), config, "照片上传", now);
}

export async function enforcePublicReportSubmissionRateLimit(
  headers: Pick<Headers, "get">,
  config: Pick<PublicUploadConfig, "rateWindowMs" | "rateMaxRequests">,
  now = new Date(),
) {
  await enforceUploadRateLimitByKey(publicReportSubmissionRateKey(getClientIp(headers)), config, "报修提交", now);
}

type PreparedPhoto = {
  id: string;
  uploadToken: string;
  tokenHash: string;
  storageKey: string;
  originalName: string;
  detected: SupportedImageType;
  bytes: Uint8Array;
  sizeBytes: number;
};

export async function uploadPublicReportPhotos(
  files: File[],
  config: Pick<PublicUploadConfig, "maxFiles" | "maxFileBytes" | "stagingTtlMs">,
  now = new Date(),
): Promise<PublicUploadResponse> {
  if (files.length === 0) {
    throw new ApiError(400, "PHOTO_REQUIRED", "请选择至少一张现场照片");
  }
  if (files.length > config.maxFiles) {
    throw new ApiError(400, "TOO_MANY_FILES", `一次最多上传 ${config.maxFiles} 张照片`);
  }

  const expiresAt = new Date(now.getTime() + config.stagingTtlMs);
  const prepared: PreparedPhoto[] = [];

  for (const [index, file] of files.entries()) {
    const position = index + 1;
    if (file.size <= 0) {
      throw new ApiError(400, "EMPTY_FILE", `第 ${position} 张照片内容为空`);
    }
    if (file.size > config.maxFileBytes) {
      throw new ApiError(413, "FILE_TOO_LARGE", `第 ${position} 张照片超过单张 ${formatBytes(config.maxFileBytes)} 的限制`);
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.byteLength === 0) {
      throw new ApiError(400, "EMPTY_FILE", `第 ${position} 张照片内容为空`);
    }
    if (bytes.byteLength > config.maxFileBytes) {
      throw new ApiError(413, "FILE_TOO_LARGE", `第 ${position} 张照片超过单张 ${formatBytes(config.maxFileBytes)} 的限制`);
    }
    const detected = detectSupportedImageType(bytes);
    if (!detected) {
      throw new ApiError(400, "UNSUPPORTED_FILE_TYPE", `第 ${position} 张照片不是有效的 JPEG、PNG 或 WebP 图片`);
    }
    const originalName = sanitizeOriginalName(file.name);
    const id = randomUUID();
    const uploadToken = randomBytes(32).toString("base64url");
    prepared.push({
      id,
      uploadToken,
      tokenHash: hashUploadToken(uploadToken),
      storageKey: buildStagingStorageKey(now, id, detected.extension),
      originalName,
      detected,
      bytes,
      sizeBytes: bytes.byteLength,
    });
  }

  const storedKeys: string[] = [];
  try {
    for (const photo of prepared) {
      await putPrivateObject({
        key: photo.storageKey,
        body: photo.bytes,
        contentType: photo.detected.mimeType,
      });
      storedKeys.push(photo.storageKey);
    }
    await getPrismaClient().publicAttachmentUpload.createMany({
      data: prepared.map((photo) => ({
        id: photo.id,
        tokenHash: photo.tokenHash,
        storageKey: photo.storageKey,
        originalName: photo.originalName,
        mimeType: photo.detected.mimeType,
        sizeBytes: photo.sizeBytes,
        expiresAt,
        createdAt: now,
      })),
    });
  } catch (error) {
    await Promise.all(storedKeys.map(async (key) => {
      try {
        await deletePrivateObject(key);
      } catch (cleanupError) {
        logger.error({ err: cleanupError, storageKey: key }, "failed to clean up staged upload object");
      }
    }));
    throw error;
  }

  return {
    uploads: prepared.map((photo) => ({
      uploadToken: photo.uploadToken,
      originalName: photo.originalName,
      mimeType: photo.detected.mimeType,
      sizeBytes: photo.sizeBytes,
      expiresAt: expiresAt.toISOString(),
    })),
  };
}

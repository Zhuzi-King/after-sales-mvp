export const PUBLIC_PHOTO_ALLOWED_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"] as const;
export type PublicPhotoMimeType = (typeof PUBLIC_PHOTO_ALLOWED_MIME_TYPES)[number];

export const DEFAULT_PUBLIC_PHOTO_MAX_FILES = 5;
export const DEFAULT_PUBLIC_PHOTO_MAX_BYTES = 8 * 1024 * 1024;

export type PublicUploadLimits = {
  maxFiles: number;
  maxFileBytes: number;
};

export type PublicUploadResponseItem = {
  uploadToken: string;
  originalName: string;
  mimeType: PublicPhotoMimeType;
  sizeBytes: number;
  expiresAt: string;
};

export type PublicUploadResponse = {
  uploads: PublicUploadResponseItem[];
};

export function formatBytes(bytes: number) {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function validatePublicPhotoSelection(
  files: ReadonlyArray<{ name?: string; size: number }>,
  limits: PublicUploadLimits,
): string | null {
  if (files.length === 0) return "请先选择要上传的现场照片。";
  if (files.length > limits.maxFiles) {
    return `一次最多上传 ${limits.maxFiles} 张照片。`;
  }
  for (const file of files) {
    if (file.size <= 0) {
      return `照片“${file.name || "未命名文件"}”内容为空，请重新选择。`;
    }
    if (file.size > limits.maxFileBytes) {
      return `照片“${file.name || "未命名文件"}”超过单张 ${formatBytes(limits.maxFileBytes)} 的限制。`;
    }
  }
  return null;
}

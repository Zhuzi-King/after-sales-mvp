import { getEnv } from "@/lib/env";

export const MULTIPART_OVERHEAD_BYTES = 256 * 1024;
export const PUBLIC_UPLOAD_STAGING_TTL_MS = 24 * 60 * 60 * 1000;

export type PublicUploadConfig = {
  maxFiles: number;
  maxFileBytes: number;
  maxRequestBytes: number;
  rateWindowMs: number;
  rateMaxRequests: number;
  stagingTtlMs: number;
};

export function getPublicUploadConfig(): PublicUploadConfig {
  const env = getEnv();
  return {
    maxFiles: env.PUBLIC_UPLOAD_MAX_FILES,
    maxFileBytes: env.PUBLIC_UPLOAD_MAX_BYTES,
    maxRequestBytes: env.PUBLIC_UPLOAD_MAX_FILES * env.PUBLIC_UPLOAD_MAX_BYTES + MULTIPART_OVERHEAD_BYTES,
    rateWindowMs: env.PUBLIC_UPLOAD_RATE_WINDOW_SECONDS * 1000,
    rateMaxRequests: env.PUBLIC_UPLOAD_RATE_MAX_REQUESTS,
    stagingTtlMs: PUBLIC_UPLOAD_STAGING_TTL_MS,
  };
}

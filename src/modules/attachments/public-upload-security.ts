import { createHash } from "node:crypto";

export function hashUploadToken(token: string) {
  return createHash("sha256").update(`after-sales-mvp:public-upload-token:${token}`).digest("hex");
}

export function getClientIp(headers: Pick<Headers, "get">) {
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp.slice(0, 128);

  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const parts = forwarded.split(",").map((part) => part.trim()).filter(Boolean);
    const last = parts.at(-1);
    if (last) return last.slice(0, 128);
  }
  return "unknown";
}

export function publicUploadRateKey(ip: string) {
  return createHash("sha256").update(`after-sales-mvp:public-upload-rate:${ip}`).digest("hex");
}

export function publicReportSubmissionRateKey(ip: string) {
  return createHash("sha256").update(`after-sales-mvp:public-report-submission-rate:${ip}`).digest("hex");
}

export function buildStagingStorageKey(createdAt: Date, id: string, extension: "jpg" | "png" | "webp") {
  const year = String(createdAt.getUTCFullYear()).padStart(4, "0");
  const month = String(createdAt.getUTCMonth() + 1).padStart(2, "0");
  return `public-report/staging/${year}/${month}/${id}.${extension}`;
}

export function sanitizeOriginalName(rawName: string | null | undefined) {
  const baseName = (rawName ?? "").replace(/\\/g, "/").split("/").at(-1) ?? "";
  const cleaned = baseName.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (!cleaned) return "photo";
  return Array.from(cleaned).slice(0, 255).join("");
}

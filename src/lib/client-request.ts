export function createClientId() {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export class RequestFailure extends Error {
  constructor(
    readonly kind: "network" | "http",
    readonly code: string | null,
    message: string,
    readonly status?: number,
  ) {
    super(message);
  }
}

export async function requestJson<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const forwardAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", forwardAbort);
  }
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    const payload = await response.json().catch(() => null) as {
      error?: { code?: string; message?: string };
    } | null;
    if (!response.ok) {
      throw new RequestFailure(
        "http",
        payload?.error?.code ?? null,
        payload?.error?.message ?? "请求失败，请稍后重试",
        response.status,
      );
    }
    return payload as T;
  } catch (error) {
    if (error instanceof RequestFailure) throw error;
    throw new RequestFailure("network", null, "网络较慢或已断开");
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", forwardAbort);
  }
}

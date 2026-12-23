const HOST_PATTERN = /^(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)*)(?::\d{1,5})?$|^\[[0-9A-Fa-f:.]+\](?::\d{1,5})?$/;

export type HeaderReader = {
  get(name: string): string | null;
};

function firstHeaderValue(value: string | null | undefined) {
  if (!value) return null;
  const first = value.split(",")[0]?.trim();
  return first || null;
}

function isAllowedHost(host: string) {
  return HOST_PATTERN.test(host);
}

export function resolvePublicOrigin(headers: HeaderReader): string {
  const forwardedHost = firstHeaderValue(headers.get("x-forwarded-host"));
  const hostHeader = firstHeaderValue(headers.get("host"));
  const host = [forwardedHost, hostHeader].find((candidate): candidate is string => Boolean(
    candidate && isAllowedHost(candidate),
  )) ?? "localhost:3000";
  const forwardedProto = firstHeaderValue(headers.get("x-forwarded-proto"))?.toLowerCase();
  const protocol = forwardedProto === "https" || forwardedProto === "http"
    ? forwardedProto
    : /^(?:localhost|127\.0\.0\.1|\[::1\])(?::|$)/.test(host)
      ? "http"
      : "https";
  return `${protocol}://${host}`;
}

export function buildUniversalReportUrl(origin: string): string {
  const url = new URL("/report", origin);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Unsupported public report origin protocol");
  }
  if (url.username || url.password) {
    throw new Error("Public report origin must not include credentials");
  }
  url.pathname = "/report";
  url.search = "";
  url.hash = "";
  return url.toString();
}

export function getUniversalReportUrl(headers: HeaderReader): string {
  return buildUniversalReportUrl(resolvePublicOrigin(headers));
}

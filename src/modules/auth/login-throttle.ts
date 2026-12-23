import { createHash } from "node:crypto";

export const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;
export const LOGIN_LOCK_THRESHOLD = 5;
export const LOGIN_BASE_LOCK_MS = 60 * 1000;
export const LOGIN_MAX_LOCK_MS = 15 * 60 * 1000;
export const LOGIN_RATE_LIMITED_CODE = "rate_limited";

export class LoginThrottledError extends Error {
  readonly code = LOGIN_RATE_LIMITED_CODE;

  constructor() {
    super("Too many failed login attempts");
    this.name = "LoginThrottledError";
  }
}

export function loginAttemptKey(username: string) {
  return createHash("sha256").update(`after-sales-mvp:login:${username}`).digest("hex");
}

export function exceededLoginFailureWindow(lastFailedAt: Date, now: Date) {
  return now.getTime() - lastFailedAt.getTime() > LOGIN_FAILURE_WINDOW_MS;
}

export function isLoginLocked(lockedUntil: Date | null, now: Date) {
  return lockedUntil !== null && lockedUntil.getTime() > now.getTime();
}

export function nextLoginLock(failedAttempts: number, now: Date) {
  if (failedAttempts < LOGIN_LOCK_THRESHOLD) return null;
  const exponent = Math.min(failedAttempts - LOGIN_LOCK_THRESHOLD, 4);
  const durationMs = Math.min(LOGIN_BASE_LOCK_MS * 2 ** exponent, LOGIN_MAX_LOCK_MS);
  return new Date(now.getTime() + durationMs);
}

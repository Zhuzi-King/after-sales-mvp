import { describe, expect, it } from "vitest";
import {
  exceededLoginFailureWindow,
  isLoginLocked,
  LOGIN_FAILURE_WINDOW_MS,
  LOGIN_MAX_LOCK_MS,
  loginAttemptKey,
  LoginThrottledError,
  nextLoginLock,
} from "../../src/modules/auth/login-throttle";

const now = new Date("2026-12-23T00:00:00.000Z");

describe("login throttle policy", () => {
  it("hashes usernames without exposing the original value", () => {
    const key = loginAttemptKey("admin.user");
    expect(key).toMatch(/^[a-f0-9]{64}$/);
    expect(key).not.toContain("admin");
    expect(loginAttemptKey("admin.user")).toBe(key);
  });

  it("only locks from the fifth failure and backs off exponentially with a cap", () => {
    expect(nextLoginLock(4, now)).toBeNull();
    expect(nextLoginLock(5, now)?.getTime()).toBe(now.getTime() + 60_000);
    expect(nextLoginLock(6, now)?.getTime()).toBe(now.getTime() + 120_000);
    expect(nextLoginLock(7, now)?.getTime()).toBe(now.getTime() + 240_000);
    expect(nextLoginLock(8, now)?.getTime()).toBe(now.getTime() + 480_000);
    expect(nextLoginLock(9, now)?.getTime()).toBe(now.getTime() + LOGIN_MAX_LOCK_MS);
    expect(nextLoginLock(20, now)?.getTime()).toBe(now.getTime() + LOGIN_MAX_LOCK_MS);
  });

  it("checks lock expiry and the inactivity window boundaries", () => {
    expect(isLoginLocked(new Date(now.getTime() + 1), now)).toBe(true);
    expect(isLoginLocked(now, now)).toBe(false);
    expect(isLoginLocked(null, now)).toBe(false);
    expect(exceededLoginFailureWindow(new Date(now.getTime() - LOGIN_FAILURE_WINDOW_MS), now)).toBe(false);
    expect(exceededLoginFailureWindow(new Date(now.getTime() - LOGIN_FAILURE_WINDOW_MS - 1), now)).toBe(true);
  });

  it("uses a rate_limited credentials error code", () => {
    expect(new LoginThrottledError().code).toBe("rate_limited");
  });
});

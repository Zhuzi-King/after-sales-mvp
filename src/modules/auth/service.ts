import { hash, verify } from "argon2";
import { z } from "zod";
import type { User } from "../../generated/prisma/client";
import { getPrismaClient } from "../../lib/prisma";
import {
  exceededLoginFailureWindow,
  isLoginLocked,
  loginAttemptKey,
  LoginThrottledError,
  nextLoginLock,
} from "./login-throttle";

const credentialsSchema = z.object({
  username: z.string().trim().min(1).max(64).transform((value) => value.toLowerCase()),
  password: z.string().min(8).max(128),
});

export function hashPassword(password: string) {
  return hash(password);
}

export function verifyPassword(passwordHash: string, password: string) {
  return verify(passwordHash, password);
}

export async function verifyCredentials(input: unknown, now = new Date()): Promise<User | null> {
  const parsed = credentialsSchema.safeParse(input);
  if (!parsed.success) return null;

  const username = parsed.data.username;
  const keyHash = loginAttemptKey(username);
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${keyHash}, 0::bigint)) IS NULL AS locked`;
    const attempt = await tx.loginAttempt.findUnique({ where: { keyHash } });
    if (attempt && isLoginLocked(attempt.lockedUntil, now)) {
      throw new LoginThrottledError();
    }

    const previousFailures = attempt && !exceededLoginFailureWindow(attempt.lastFailedAt, now)
      ? attempt.failedAttempts
      : 0;
    const user = await tx.user.findUnique({ where: { username } });
    const passwordMatches = user !== null && await verifyPassword(user.passwordHash, parsed.data.password);
    if (!user || user.status !== "ACTIVE" || !passwordMatches) {
      const failedAttempts = previousFailures + 1;
      const lockedUntil = nextLoginLock(failedAttempts, now);
      await tx.loginAttempt.upsert({
        where: { keyHash },
        create: { keyHash, failedAttempts, lockedUntil, lastFailedAt: now },
        update: { failedAttempts, lockedUntil, lastFailedAt: now },
      });
      return null;
    }

    await tx.loginAttempt.deleteMany({ where: { keyHash } });
    return tx.user.update({
      where: { id: user.id },
      data: { lastLoginAt: now },
    });
  });
}

export function getSessionUser(userId: string, sessionVersion: number): Promise<User | null> {
  return getPrismaClient().user.findFirst({
    where: {
      id: userId,
      status: "ACTIVE",
      sessionVersion,
    },
  });
}

export async function invalidateUserSessions(userId: string) {
  await getPrismaClient().user.update({
    where: { id: userId },
    data: { sessionVersion: { increment: 1 } },
  });
}

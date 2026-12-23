import { hash, verify } from "argon2";
import { z } from "zod";
import type { User } from "../../generated/prisma/client";
import { getPrismaClient } from "../../lib/prisma";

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

export async function verifyCredentials(input: unknown): Promise<User | null> {
  const parsed = credentialsSchema.safeParse(input);
  if (!parsed.success) return null;

  const prisma = getPrismaClient();
  const user = await prisma.user.findUnique({ where: { username: parsed.data.username } });
  if (!user || user.status !== "ACTIVE") return null;
  if (!await verifyPassword(user.passwordHash, parsed.data.password)) return null;

  return prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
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

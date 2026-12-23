import type { Prisma, User } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import { hashPassword, verifyPassword } from "../auth/service";
import { changePasswordSchema, createUserSchema, listUsersQuerySchema, normalizeWorkerType, resetPasswordSchema, updateUserSchema } from "./validation";

export function toSafeUser(user: User) {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    phone: user.phone,
    role: user.role,
    workerType: user.workerType,
    status: user.status,
    lastLoginAt: user.lastLoginAt,
    sessionVersion: user.sessionVersion,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

function auditSnapshot(user: User) {
  const safeUser = toSafeUser(user);
  return {
    ...safeUser,
    lastLoginAt: safeUser.lastLoginAt?.toISOString() ?? null,
    createdAt: safeUser.createdAt.toISOString(),
    updatedAt: safeUser.updatedAt.toISOString(),
  };
}

export async function listUsers(input: unknown) {
  const query = listUsersQuerySchema.parse(input);
  const where = query.query ? {
    OR: [
      { username: { contains: query.query, mode: "insensitive" as const } },
      { name: { contains: query.query, mode: "insensitive" as const } },
      { phone: { contains: query.query, mode: "insensitive" as const } },
    ],
  } : {};
  const prisma = getPrismaClient();
  const [total, users] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  return { users: users.map(toSafeUser), total, page: query.page, pageSize: query.pageSize };
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

export async function createUser(actorId: string, input: unknown) {
  const data = createUserSchema.parse(input);
  const workerType = normalizeWorkerType(data.role, data.workerType);
  const passwordHash = await hashPassword(data.password);
  const prisma = getPrismaClient();
  try {
    return await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          username: data.username,
          passwordHash,
          name: data.name,
          phone: data.phone,
          role: data.role,
          workerType,
        },
      });
      await tx.auditLog.create({
        data: { actorId, action: "USER_CREATE", entityType: "USER", entityId: user.id, afterData: auditSnapshot(user) },
      });
      return toSafeUser(user);
    });
  } catch (error) {
    if (isUniqueViolation(error)) throw new ApiError(409, "USERNAME_EXISTS", "登录名已存在");
    throw error;
  }
}

async function lockAdminInvariant(tx: Prisma.TransactionClient) {
  // Serializes admin demotion/disable checks so two admins cannot remove each other concurrently.
  await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended('after-sales-mvp:users.active-admin-invariant', 0::bigint)) IS NULL AS locked`;
}

async function assertRemainingAdmin(tx: Prisma.TransactionClient, userId: string) {
  const count = await tx.user.count({ where: { id: { not: userId }, role: "ADMIN", status: "ACTIVE" } });
  if (count === 0) throw new ApiError(409, "LAST_ADMIN", "必须至少保留一名启用状态的管理员");
}

export async function updateUser(actorId: string, userId: string, input: unknown) {
  const data = updateUserSchema.parse(input);
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await lockAdminInvariant(tx);
    const before = await tx.user.findUnique({ where: { id: userId } });
    if (!before) throw new ApiError(404, "USER_NOT_FOUND", "用户不存在");
    if (actorId === userId && data.role && data.role !== "ADMIN") {
      throw new ApiError(400, "SELF_ROLE_CHANGE", "不能修改自己的管理员角色");
    }
    if (before.role === "ADMIN" && before.status === "ACTIVE" && data.role && data.role !== "ADMIN") {
      await assertRemainingAdmin(tx, userId);
    }
    const role = data.role ?? before.role;
    const workerType = data.role || data.workerType !== undefined
      ? normalizeWorkerType(role, data.workerType ?? before.workerType)
      : before.workerType;
    const user = await tx.user.update({
      where: { id: userId },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.phone !== undefined ? { phone: data.phone } : {}),
        role,
        workerType,
        ...(role !== before.role ? { sessionVersion: { increment: 1 } } : {}),
      },
    });
    await tx.auditLog.create({
      data: { actorId, action: "USER_UPDATE", entityType: "USER", entityId: user.id, beforeData: auditSnapshot(before), afterData: auditSnapshot(user) },
    });
    return toSafeUser(user);
  });
}

export async function setUserStatus(actorId: string, userId: string, status: "ACTIVE" | "DISABLED") {
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    await lockAdminInvariant(tx);
    const before = await tx.user.findUnique({ where: { id: userId } });
    if (!before) throw new ApiError(404, "USER_NOT_FOUND", "用户不存在");
    if (status === "DISABLED" && actorId === userId) throw new ApiError(400, "SELF_DISABLE", "不能停用自己的账号");
    if (status === "DISABLED" && before.role === "ADMIN" && before.status === "ACTIVE") {
      await assertRemainingAdmin(tx, userId);
    }
    const user = await tx.user.update({
      where: { id: userId },
      data: {
        status,
        ...(status === "DISABLED" ? { sessionVersion: { increment: 1 } } : {}),
      },
    });
    await tx.auditLog.create({
      data: { actorId, action: status === "DISABLED" ? "USER_DISABLE" : "USER_ENABLE", entityType: "USER", entityId: user.id, beforeData: auditSnapshot(before), afterData: auditSnapshot(user) },
    });
    return toSafeUser(user);
  });
}

export async function resetUserPassword(actorId: string, userId: string, input: unknown) {
  const { password } = resetPasswordSchema.parse(input);
  const passwordHash = await hashPassword(password);
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const before = await tx.user.findUnique({ where: { id: userId } });
    if (!before) throw new ApiError(404, "USER_NOT_FOUND", "用户不存在");
    const user = await tx.user.update({
      where: { id: userId },
      data: { passwordHash, sessionVersion: { increment: 1 } },
    });
    await tx.auditLog.create({
      data: { actorId, action: "USER_RESET_PASSWORD", entityType: "USER", entityId: user.id, afterData: { sessionVersion: user.sessionVersion } },
    });
    return toSafeUser(user);
  });
}

export async function changeOwnPassword(userId: string, input: unknown) {
  const { currentPassword, newPassword } = changePasswordSchema.parse(input);
  const passwordHash = await hashPassword(newPassword);
  const prisma = getPrismaClient();
  return prisma.$transaction(async (tx) => {
    const before = await tx.user.findFirst({ where: { id: userId, status: "ACTIVE" } });
    if (!before) throw new ApiError(401, "UNAUTHENTICATED", "请先登录或重新登录");
    if (!await verifyPassword(before.passwordHash, currentPassword)) {
      throw new ApiError(400, "INVALID_CURRENT_PASSWORD", "当前密码不正确");
    }
    const result = await tx.user.updateMany({
      where: {
        id: userId,
        status: "ACTIVE",
        passwordHash: before.passwordHash,
        sessionVersion: before.sessionVersion,
      },
      data: { passwordHash, sessionVersion: { increment: 1 } },
    });
    if (result.count === 0) {
      throw new ApiError(409, "PASSWORD_CHANGED", "密码已被修改，请重新登录");
    }
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    await tx.auditLog.create({
      data: {
        actorId: userId,
        action: "USER_CHANGE_PASSWORD",
        entityType: "USER",
        entityId: user.id,
        afterData: { sessionVersion: user.sessionVersion },
      },
    });
    return toSafeUser(user);
  });
}

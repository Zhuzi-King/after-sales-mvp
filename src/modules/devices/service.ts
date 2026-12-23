import type { Device, Prisma } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import {
  createDeviceSchema,
  entityIdSchema,
  listDevicesQuerySchema,
  updateDeviceSchema,
} from "./validation";

const deviceStoreSelect = {
  id: true,
  storeCode: true,
  name: true,
  address: true,
  status: true,
  customer: {
    select: {
      id: true,
      customerCode: true,
      name: true,
      status: true,
    },
  },
} satisfies Prisma.StoreSelect;

type DeviceWithStore = Prisma.DeviceGetPayload<{
  include: { store: { select: typeof deviceStoreSelect } };
}>;

function toDateOnly(value: Date | null) {
  return value ? value.toISOString().slice(0, 10) : null;
}

function toDateValue(value: string | null) {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

function parseEntityId(value: string) {
  return entityIdSchema.parse(value);
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

function uniqueConflictError(error: unknown) {
  if (!isUniqueViolation(error)) return null;
  const meta = (error as { meta?: unknown }).meta;
  const target = JSON.stringify(meta ?? "");
  if (target.includes("serial_no") || target.includes("serialNo")) {
    return new ApiError(409, "SERIAL_NO_EXISTS", "设备 SN 已存在");
  }
  if (target.includes("device_code") || target.includes("deviceCode")) {
    return new ApiError(409, "DEVICE_CODE_EXISTS", "设备编号已存在");
  }
  return new ApiError(409, "DEVICE_ARCHIVE_CONFLICT", "设备编号或 SN 已存在");
}

export function toDevice(device: DeviceWithStore) {
  return {
    id: device.id,
    storeId: device.storeId,
    store: device.store,
    deviceCode: device.deviceCode,
    serialNo: device.serialNo,
    brand: device.brand,
    productSeries: device.productSeries,
    model: device.model,
    installedAt: toDateOnly(device.installedAt),
    warrantyStart: toDateOnly(device.warrantyStart),
    warrantyEnd: toDateOnly(device.warrantyEnd),
    status: device.status,
    createdAt: device.createdAt,
    updatedAt: device.updatedAt,
  };
}

function deviceAuditSnapshot(device: Device) {
  return {
    id: device.id,
    storeId: device.storeId,
    deviceCode: device.deviceCode,
    serialNo: device.serialNo,
    brand: device.brand,
    productSeries: device.productSeries,
    model: device.model,
    installedAt: toDateOnly(device.installedAt),
    warrantyStart: toDateOnly(device.warrantyStart),
    warrantyEnd: toDateOnly(device.warrantyEnd),
    status: device.status,
    createdAt: device.createdAt.toISOString(),
    updatedAt: device.updatedAt.toISOString(),
  };
}

async function assertStoreExists(tx: Prisma.TransactionClient, storeId: string) {
  const store = await tx.store.findUnique({ where: { id: storeId }, select: { id: true } });
  if (!store) throw new ApiError(404, "STORE_NOT_FOUND", "所属门店不存在");
}

async function assertArchiveUnique(
  tx: Prisma.TransactionClient,
  deviceCode: string | undefined,
  serialNo: string | undefined,
  excludeId?: string,
) {
  const conditions: Prisma.DeviceWhereInput[] = [];
  if (deviceCode !== undefined) conditions.push({ deviceCode });
  if (serialNo !== undefined) conditions.push({ serialNo });
  if (conditions.length === 0) return;
  const conflict = await tx.device.findFirst({
    where: {
      ...(excludeId ? { id: { not: excludeId } } : {}),
      OR: conditions,
    },
    select: { deviceCode: true, serialNo: true },
  });
  if (!conflict) return;
  if (deviceCode !== undefined && conflict.deviceCode === deviceCode) {
    throw new ApiError(409, "DEVICE_CODE_EXISTS", "设备编号已存在");
  }
  if (serialNo !== undefined && conflict.serialNo === serialNo) {
    throw new ApiError(409, "SERIAL_NO_EXISTS", "设备 SN 已存在");
  }
}

export async function listDevices(input: unknown = {}) {
  const query = listDevicesQuerySchema.parse(input);
  const where: Prisma.DeviceWhereInput = {};
  if (query.status) where.status = query.status;
  if (query.storeId) where.storeId = query.storeId;
  if (query.customerId) where.store = { is: { customerId: query.customerId } };
  if (query.query) {
    where.OR = [
      { deviceCode: { contains: query.query, mode: "insensitive" } },
      { serialNo: { contains: query.query, mode: "insensitive" } },
      { brand: { contains: query.query, mode: "insensitive" } },
      { productSeries: { contains: query.query, mode: "insensitive" } },
      { model: { contains: query.query, mode: "insensitive" } },
      {
        store: {
          is: {
            OR: [
              { storeCode: { contains: query.query, mode: "insensitive" } },
              { name: { contains: query.query, mode: "insensitive" } },
              {
                customer: {
                  is: {
                    OR: [
                      { customerCode: { contains: query.query, mode: "insensitive" } },
                      { name: { contains: query.query, mode: "insensitive" } },
                    ],
                  },
                },
              },
            ],
          },
        },
      },
    ];
  }
  const prisma = getPrismaClient();
  const [total, devices] = await Promise.all([
    prisma.device.count({ where }),
    prisma.device.findMany({
      where,
      include: { store: { select: deviceStoreSelect } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  return {
    devices: devices.map(toDevice),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function createDevice(actorId: string, input: unknown) {
  const data = createDeviceSchema.parse(input);
  const prisma = getPrismaClient();
  try {
    return await prisma.$transaction(async (tx) => {
      await assertStoreExists(tx, data.storeId);
      await assertArchiveUnique(tx, data.deviceCode, data.serialNo);
      const device = await tx.device.create({
        data: {
          storeId: data.storeId,
          deviceCode: data.deviceCode,
          serialNo: data.serialNo,
          brand: data.brand ?? null,
          productSeries: data.productSeries,
          model: data.model ?? null,
          installedAt: data.installedAt ? toDateValue(data.installedAt) : null,
          warrantyStart: data.warrantyStart ? toDateValue(data.warrantyStart) : null,
          warrantyEnd: data.warrantyEnd ? toDateValue(data.warrantyEnd) : null,
        },
        include: { store: { select: deviceStoreSelect } },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: "DEVICE_CREATE",
          entityType: "DEVICE",
          entityId: device.id,
          afterData: deviceAuditSnapshot(device),
        },
      });
      return toDevice(device);
    });
  } catch (error) {
    const conflict = uniqueConflictError(error);
    if (conflict) throw conflict;
    throw error;
  }
}

export async function updateDevice(actorId: string, deviceId: string, input: unknown) {
  const id = parseEntityId(deviceId);
  const data = updateDeviceSchema.parse(input);
  const prisma = getPrismaClient();
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.device.findUnique({ where: { id } });
      if (!before) throw new ApiError(404, "DEVICE_NOT_FOUND", "设备不存在");
      if (data.storeId && data.storeId !== before.storeId) {
        await assertStoreExists(tx, data.storeId);
      }
      await assertArchiveUnique(tx, data.deviceCode, data.serialNo, id);
      const effectiveWarrantyStart = data.warrantyStart !== undefined ? data.warrantyStart : toDateOnly(before.warrantyStart);
      const effectiveWarrantyEnd = data.warrantyEnd !== undefined ? data.warrantyEnd : toDateOnly(before.warrantyEnd);
      if (effectiveWarrantyStart && effectiveWarrantyEnd && effectiveWarrantyEnd < effectiveWarrantyStart) {
        throw new ApiError(400, "INVALID_WARRANTY_RANGE", "保修结束日期不能早于保修开始日期");
      }
      const device = await tx.device.update({
        where: { id },
        data: {
          ...(data.storeId !== undefined ? { storeId: data.storeId } : {}),
          ...(data.deviceCode !== undefined ? { deviceCode: data.deviceCode } : {}),
          ...(data.serialNo !== undefined ? { serialNo: data.serialNo } : {}),
          ...(data.brand !== undefined ? { brand: data.brand } : {}),
          ...(data.productSeries !== undefined ? { productSeries: data.productSeries } : {}),
          ...(data.model !== undefined ? { model: data.model } : {}),
          ...(data.installedAt !== undefined ? { installedAt: toDateValue(data.installedAt) } : {}),
          ...(data.warrantyStart !== undefined ? { warrantyStart: toDateValue(data.warrantyStart) } : {}),
          ...(data.warrantyEnd !== undefined ? { warrantyEnd: toDateValue(data.warrantyEnd) } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
        },
        include: { store: { select: deviceStoreSelect } },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: "DEVICE_UPDATE",
          entityType: "DEVICE",
          entityId: device.id,
          beforeData: deviceAuditSnapshot(before),
          afterData: deviceAuditSnapshot(device),
        },
      });
      return toDevice(device);
    });
  } catch (error) {
    const conflict = uniqueConflictError(error);
    if (conflict) throw conflict;
    throw error;
  }
}

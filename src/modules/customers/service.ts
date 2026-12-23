import type { Customer, Prisma, Store } from "../../generated/prisma/client";
import { ApiError } from "../../lib/api";
import { getPrismaClient } from "../../lib/prisma";
import {
  createCustomerSchema,
  createStoreSchema,
  entityIdSchema,
  listCustomerOptionsQuerySchema,
  listCustomersQuerySchema,
  listStoreOptionsQuerySchema,
  listStoresQuerySchema,
  updateCustomerSchema,
  updateStoreSchema,
} from "./validation";

const storeCustomerSelect = {
  id: true,
  customerCode: true,
  name: true,
  status: true,
} satisfies Prisma.CustomerSelect;

type StoreWithCustomer = Prisma.StoreGetPayload<{
  include: { customer: { select: typeof storeCustomerSelect } };
}>;

export function toCustomer(customer: Customer) {
  return {
    id: customer.id,
    customerCode: customer.customerCode,
    name: customer.name,
    contactName: customer.contactName,
    contactPhone: customer.contactPhone,
    status: customer.status,
    notes: customer.notes,
    createdAt: customer.createdAt,
    updatedAt: customer.updatedAt,
  };
}

export function toStore(store: StoreWithCustomer) {
  return {
    id: store.id,
    customerId: store.customerId,
    customer: store.customer,
    storeCode: store.storeCode,
    name: store.name,
    address: store.address,
    contactName: store.contactName,
    contactPhone: store.contactPhone,
    status: store.status,
    createdAt: store.createdAt,
    updatedAt: store.updatedAt,
  };
}

function customerAuditSnapshot(customer: Customer) {
  return {
    id: customer.id,
    customerCode: customer.customerCode,
    name: customer.name,
    contactName: customer.contactName,
    contactPhone: customer.contactPhone,
    status: customer.status,
    notes: customer.notes,
    createdAt: customer.createdAt.toISOString(),
    updatedAt: customer.updatedAt.toISOString(),
  };
}

function storeAuditSnapshot(store: Store | StoreWithCustomer) {
  return {
    id: store.id,
    customerId: store.customerId,
    storeCode: store.storeCode,
    name: store.name,
    address: store.address,
    contactName: store.contactName,
    contactPhone: store.contactPhone,
    status: store.status,
    createdAt: store.createdAt.toISOString(),
    updatedAt: store.updatedAt.toISOString(),
  };
}

function isUniqueViolation(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && error.code === "P2002";
}

function parseEntityId(value: string) {
  return entityIdSchema.parse(value);
}

export async function listCustomers(input: unknown = {}) {
  const query = listCustomersQuerySchema.parse(input);
  const where: Prisma.CustomerWhereInput = {};
  if (query.status) where.status = query.status;
  if (query.query) {
    where.OR = [
      { customerCode: { contains: query.query, mode: "insensitive" } },
      { name: { contains: query.query, mode: "insensitive" } },
      { contactName: { contains: query.query, mode: "insensitive" } },
      { contactPhone: { contains: query.query, mode: "insensitive" } },
    ];
  }
  const prisma = getPrismaClient();
  const [total, customers] = await Promise.all([
    prisma.customer.count({ where }),
    prisma.customer.findMany({
      where,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  return {
    customers: customers.map(toCustomer),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function listCustomerOptions(input: unknown = {}) {
  const query = listCustomerOptionsQuerySchema.parse(input);
  const where: Prisma.CustomerWhereInput = {};
  if (!query.includeDisabled) where.status = "ACTIVE";
  if (query.query) {
    where.OR = [
      { customerCode: { contains: query.query, mode: "insensitive" } },
      { name: { contains: query.query, mode: "insensitive" } },
    ];
  }
  const customers = await getPrismaClient().customer.findMany({
    where,
    orderBy: [{ name: "asc" }, { customerCode: "asc" }],
    take: query.limit,
    select: {
      id: true,
      customerCode: true,
      name: true,
      contactName: true,
      contactPhone: true,
      status: true,
    },
  });
  return { customers };
}

export async function createCustomer(actorId: string, input: unknown) {
  const data = createCustomerSchema.parse(input);
  const prisma = getPrismaClient();
  try {
    return await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.create({
        data: {
          customerCode: data.customerCode,
          name: data.name,
          contactName: data.contactName ?? null,
          contactPhone: data.contactPhone ?? null,
          notes: data.notes ?? null,
        },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: "CUSTOMER_CREATE",
          entityType: "CUSTOMER",
          entityId: customer.id,
          afterData: customerAuditSnapshot(customer),
        },
      });
      return toCustomer(customer);
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiError(409, "CUSTOMER_CODE_EXISTS", "客户编号已存在");
    }
    throw error;
  }
}

export async function updateCustomer(actorId: string, customerId: string, input: unknown) {
  const id = parseEntityId(customerId);
  const data = updateCustomerSchema.parse(input);
  const prisma = getPrismaClient();
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.customer.findUnique({ where: { id } });
      if (!before) throw new ApiError(404, "CUSTOMER_NOT_FOUND", "客户不存在");
      const customer = await tx.customer.update({
        where: { id },
        data: {
          ...(data.customerCode !== undefined ? { customerCode: data.customerCode } : {}),
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.contactName !== undefined ? { contactName: data.contactName } : {}),
          ...(data.contactPhone !== undefined ? { contactPhone: data.contactPhone } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
          ...(data.notes !== undefined ? { notes: data.notes } : {}),
        },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: "CUSTOMER_UPDATE",
          entityType: "CUSTOMER",
          entityId: customer.id,
          beforeData: customerAuditSnapshot(before),
          afterData: customerAuditSnapshot(customer),
        },
      });
      return toCustomer(customer);
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiError(409, "CUSTOMER_CODE_EXISTS", "客户编号已存在");
    }
    throw error;
  }
}

export async function listStores(input: unknown = {}) {
  const query = listStoresQuerySchema.parse(input);
  const where: Prisma.StoreWhereInput = {};
  if (query.customerId) where.customerId = query.customerId;
  if (query.status) where.status = query.status;
  if (query.query) {
    where.OR = [
      { storeCode: { contains: query.query, mode: "insensitive" } },
      { name: { contains: query.query, mode: "insensitive" } },
      { address: { contains: query.query, mode: "insensitive" } },
      { contactName: { contains: query.query, mode: "insensitive" } },
      { contactPhone: { contains: query.query, mode: "insensitive" } },
    ];
  }
  const prisma = getPrismaClient();
  const [total, stores] = await Promise.all([
    prisma.store.count({ where }),
    prisma.store.findMany({
      where,
      include: { customer: { select: storeCustomerSelect } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  return {
    stores: stores.map(toStore),
    total,
    page: query.page,
    pageSize: query.pageSize,
  };
}

export async function listStoreOptions(input: unknown) {
  const query = listStoreOptionsQuerySchema.parse(input);
  const includeDisabled = query.includeDisabled === true || query.includeDisabled === "true";
  const where: Prisma.StoreWhereInput = { customerId: query.customerId };
  if (!includeDisabled) {
    where.status = "ACTIVE";
    where.customer = { status: "ACTIVE" };
  }
  if (query.query) {
    where.OR = [
      { storeCode: { contains: query.query, mode: "insensitive" } },
      { name: { contains: query.query, mode: "insensitive" } },
      { address: { contains: query.query, mode: "insensitive" } },
    ];
  }
  const baseSelect = {
    id: true,
    customerId: true,
    storeCode: true,
    name: true,
    address: true,
    contactName: true,
    contactPhone: true,
  } satisfies Prisma.StoreSelect;
  const stores = await getPrismaClient().store.findMany({
    where,
    orderBy: [{ name: "asc" }, { storeCode: "asc" }],
    take: query.limit,
    select: includeDisabled ? { ...baseSelect, status: true } : baseSelect,
  });
  return { stores };
}

export async function createStore(actorId: string, input: unknown) {
  const data = createStoreSchema.parse(input);
  const prisma = getPrismaClient();
  try {
    return await prisma.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({
        where: { id: data.customerId },
        select: { id: true },
      });
      if (!customer) throw new ApiError(404, "CUSTOMER_NOT_FOUND", "所属客户不存在");
      const store = await tx.store.create({
        data: {
          customerId: data.customerId,
          storeCode: data.storeCode,
          name: data.name,
          address: data.address,
          contactName: data.contactName ?? null,
          contactPhone: data.contactPhone ?? null,
        },
        include: { customer: { select: storeCustomerSelect } },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: "STORE_CREATE",
          entityType: "STORE",
          entityId: store.id,
          afterData: storeAuditSnapshot(store),
        },
      });
      return toStore(store);
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiError(409, "STORE_CODE_EXISTS", "门店编号已存在");
    }
    throw error;
  }
}

export async function updateStore(actorId: string, storeId: string, input: unknown) {
  const id = parseEntityId(storeId);
  const data = updateStoreSchema.parse(input);
  const prisma = getPrismaClient();
  try {
    return await prisma.$transaction(async (tx) => {
      const before = await tx.store.findUnique({ where: { id } });
      if (!before) throw new ApiError(404, "STORE_NOT_FOUND", "门店不存在");
      if (data.customerId && data.customerId !== before.customerId) {
        const customer = await tx.customer.findUnique({
          where: { id: data.customerId },
          select: { id: true },
        });
        if (!customer) throw new ApiError(404, "CUSTOMER_NOT_FOUND", "所属客户不存在");
      }
      const store = await tx.store.update({
        where: { id },
        data: {
          ...(data.customerId !== undefined ? { customerId: data.customerId } : {}),
          ...(data.storeCode !== undefined ? { storeCode: data.storeCode } : {}),
          ...(data.name !== undefined ? { name: data.name } : {}),
          ...(data.address !== undefined ? { address: data.address } : {}),
          ...(data.contactName !== undefined ? { contactName: data.contactName } : {}),
          ...(data.contactPhone !== undefined ? { contactPhone: data.contactPhone } : {}),
          ...(data.status !== undefined ? { status: data.status } : {}),
        },
        include: { customer: { select: storeCustomerSelect } },
      });
      await tx.auditLog.create({
        data: {
          actorId,
          action: "STORE_UPDATE",
          entityType: "STORE",
          entityId: store.id,
          beforeData: storeAuditSnapshot(before),
          afterData: storeAuditSnapshot(store),
        },
      });
      return toStore(store);
    });
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ApiError(409, "STORE_CODE_EXISTS", "门店编号已存在");
    }
    throw error;
  }
}

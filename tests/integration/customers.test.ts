import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createCustomer,
  createStore,
  listCustomerOptions,
  listCustomers,
  listStoreOptions,
  listStores,
  updateCustomer,
  updateStore,
} from "../../src/modules/customers/service";

const client = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T2A${randomUUID().slice(0, 8).toUpperCase()}`;
let actorIds: string[] = [];

function code(label: string) {
  return `${prefix}-${label}`;
}

async function createActor(role = "ADMIN") {
  const id = randomUUID();
  await client.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, updated_at)
     VALUES ($1, $2, 'test-hash', '客户档案测试员', $3, NULL, 'ACTIVE', 0, CURRENT_TIMESTAMP)`,
    [id, `cust-test-${randomUUID()}`, role],
  );
  actorIds.push(id);
  return id;
}

describe("customer and store archive service", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await client.connect();
  });

  afterEach(async () => {
    if (actorIds.length > 0) {
      await client.query("DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])", [actorIds]);
    }
    await client.query("DELETE FROM stores WHERE store_code LIKE $1", [`${prefix}%`]);
    await client.query("DELETE FROM customers WHERE customer_code LIKE $1", [`${prefix}%`]);
    if (actorIds.length > 0) {
      await client.query("DELETE FROM users WHERE id = ANY($1::uuid[])", [actorIds]);
    }
    actorIds = [];
  });

  afterAll(async () => {
    await client.end();
  });

  it("creates a normalized customer and writes audit without exposing unrelated data", async () => {
    const actorId = await createActor();
    const customer = await createCustomer(actorId, {
      customerCode: ` ${code("cust-01")} `,
      name: " 测试客户一 ",
      contactName: " ",
      contactPhone: " 010-12345678 ",
      notes: "",
    });

    expect(customer).toMatchObject({
      customerCode: code("CUST-01"),
      name: "测试客户一",
      contactName: null,
      contactPhone: "010-12345678",
      notes: null,
      status: "ACTIVE",
    });
    const audit = await client.query(
      `SELECT actor_id, action, entity_type, before_data, after_data
       FROM audit_logs WHERE entity_id = $1`,
      [customer.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      actor_id: actorId,
      action: "CUSTOMER_CREATE",
      entity_type: "CUSTOMER",
      before_data: null,
    });
    expect(audit.rows[0].after_data).toMatchObject({
      customerCode: code("CUST-01"),
      status: "ACTIVE",
      contactPhone: "010-12345678",
    });
  });

  it("rejects duplicate customer codes and keeps one record under concurrent creation", async () => {
    const actorId = await createActor();
    const input = { customerCode: code("dup"), name: "重复客户" };
    await createCustomer(actorId, input);
    await expect(createCustomer(actorId, { ...input, customerCode: code("DUP").toLowerCase() }))
      .rejects.toMatchObject({ status: 409, code: "CUSTOMER_CODE_EXISTS" });

    const concurrentInput = { customerCode: code("race"), name: "并发放客户" };
    const outcomes = await Promise.allSettled([
      createCustomer(actorId, concurrentInput),
      createCustomer(actorId, concurrentInput),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ status: 409, code: "CUSTOMER_CODE_EXISTS" });

    const count = await client.query(
      "SELECT count(*)::int AS count FROM customers WHERE customer_code IN ($1, $2)",
      [code("DUP"), code("RACE")],
    );
    expect(count.rows[0].count).toBe(2);
    const audits = await client.query(
      "SELECT count(*)::int AS count FROM audit_logs WHERE actor_id = $1 AND action = 'CUSTOMER_CREATE'",
      [actorId],
    );
    expect(audits.rows[0].count).toBe(2);
  });

  it("updates customer fields and status with before/after audit snapshots", async () => {
    const actorId = await createActor();
    const customer = await createCustomer(actorId, {
      customerCode: code("edit"),
      name: "待修改客户",
      notes: "原备注",
      contactName: "原联系人",
    });

    const updated = await updateCustomer(actorId, customer.id, {
      name: "已修改客户",
      status: "DISABLED",
      notes: "",
      contactPhone: "021-87654321",
    });
    expect(updated).toMatchObject({
      name: "已修改客户",
      status: "DISABLED",
      notes: null,
      contactName: "原联系人",
      contactPhone: "021-87654321",
    });

    const audit = await client.query(
      `SELECT action, before_data, after_data FROM audit_logs
       WHERE entity_id = $1 AND action = 'CUSTOMER_UPDATE'`,
      [customer.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].before_data).toMatchObject({ name: "待修改客户", status: "ACTIVE", notes: "原备注" });
    expect(audit.rows[0].after_data).toMatchObject({ name: "已修改客户", status: "DISABLED", notes: null });

    await expect(updateCustomer(actorId, randomUUID(), { name: "不存在" }))
      .rejects.toMatchObject({ status: 404, code: "CUSTOMER_NOT_FOUND" });
  });

  it("paginates, searches and filters customers on the server", async () => {
    const actorId = await createActor();
    for (let index = 1; index <= 5; index += 1) {
      const customer = await createCustomer(actorId, {
        customerCode: code(`P${index}`),
        name: `分页客户${index}`,
      });
      if (index === 2) await updateCustomer(actorId, customer.id, { status: "DISABLED" });
    }

    const firstPage = await listCustomers({ query: prefix, page: 1, pageSize: 2 });
    expect(firstPage.total).toBe(5);
    expect(firstPage.page).toBe(1);
    expect(firstPage.pageSize).toBe(2);
    expect(firstPage.customers).toHaveLength(2);

    const thirdPage = await listCustomers({ query: prefix, page: 3, pageSize: 2 });
    expect(thirdPage.customers).toHaveLength(1);

    const allCodes = new Set<string>();
    for (let page = 1; page <= 3; page += 1) {
      const result = await listCustomers({ query: prefix, page, pageSize: 2 });
      result.customers.forEach((customer) => allCodes.add(customer.customerCode));
    }
    expect(allCodes.size).toBe(5);

    const disabled = await listCustomers({ query: prefix, status: "DISABLED" });
    expect(disabled.total).toBe(1);
    expect(disabled.customers[0].customerCode).toBe(code("P2"));

    const exact = await listCustomers({ query: code("p3") });
    expect(exact.total).toBe(1);
    expect(exact.customers[0].name).toBe("分页客户3");
  });

  it("creates stores under existing customers, enforces unique codes and audits each change", async () => {
    const actorId = await createActor();
    const customer = await createCustomer(actorId, { customerCode: code("sc"), name: "门店所属客户" });

    const store = await createStore(actorId, {
      customerId: customer.id,
      storeCode: ` ${code("store-01")} `,
      name: " 一号门店 ",
      address: " 测试路 1 号 ",
    });
    expect(store).toMatchObject({
      customerId: customer.id,
      storeCode: code("STORE-01"),
      name: "一号门店",
      address: "测试路 1 号",
      status: "ACTIVE",
    });
    expect(store.customer).toEqual({
      id: customer.id,
      customerCode: code("SC"),
      name: "门店所属客户",
      status: "ACTIVE",
    });

    const audit = await client.query(
      `SELECT action, entity_type, after_data FROM audit_logs WHERE entity_id = $1`,
      [store.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ action: "STORE_CREATE", entity_type: "STORE" });
    expect(audit.rows[0].after_data).toMatchObject({ storeCode: code("STORE-01"), customerId: customer.id });

    await expect(createStore(actorId, {
      customerId: randomUUID(),
      storeCode: code("store-missing"),
      name: "无客户门店",
      address: "测试路",
    })).rejects.toMatchObject({ status: 404, code: "CUSTOMER_NOT_FOUND" });

    await expect(createStore(actorId, {
      customerId: customer.id,
      storeCode: code("STORE-01").toLowerCase(),
      name: "重复门店",
      address: "测试路 2 号",
    })).rejects.toMatchObject({ status: 409, code: "STORE_CODE_EXISTS" });

    const audits = await client.query(
      "SELECT count(*)::int AS count FROM audit_logs WHERE actor_id = $1 AND action = 'STORE_CREATE'",
      [actorId],
    );
    expect(audits.rows[0].count).toBe(1);
  });

  it("updates a store, reassigns its customer and records before/after audit", async () => {
    const actorId = await createActor();
    const firstCustomer = await createCustomer(actorId, { customerCode: code("m1"), name: "原客户" });
    const secondCustomer = await createCustomer(actorId, { customerCode: code("m2"), name: "新客户" });
    const store = await createStore(actorId, {
      customerId: firstCustomer.id,
      storeCode: code("move-store"),
      name: "迁移门店",
      address: "原地址",
    });

    const updated = await updateStore(actorId, store.id, {
      customerId: secondCustomer.id,
      name: "已迁移门店",
      address: "新地址",
      status: "DISABLED",
    });
    expect(updated).toMatchObject({
      customerId: secondCustomer.id,
      name: "已迁移门店",
      address: "新地址",
      status: "DISABLED",
      customer: { id: secondCustomer.id, name: "新客户" },
    });
    const audit = await client.query(
      `SELECT before_data, after_data FROM audit_logs
       WHERE entity_id = $1 AND action = 'STORE_UPDATE'`,
      [store.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].before_data).toMatchObject({ customerId: firstCustomer.id, status: "ACTIVE" });
    expect(audit.rows[0].after_data).toMatchObject({ customerId: secondCustomer.id, status: "DISABLED" });

    await expect(updateStore(actorId, randomUUID(), { name: "不存在" }))
      .rejects.toMatchObject({ status: 404, code: "STORE_NOT_FOUND" });
    await expect(updateStore(actorId, store.id, { customerId: randomUUID() }))
      .rejects.toMatchObject({ status: 404, code: "CUSTOMER_NOT_FOUND" });
  });

  it("filters stores and limits work-order options to active customers and active stores", async () => {
    const actorId = await createActor();
    const activeCustomer = await createCustomer(actorId, { customerCode: code("opt-a"), name: "启用客户" });
    const disabledCustomer = await createCustomer(actorId, { customerCode: code("opt-b"), name: "停用客户" });
    const activeStore = await createStore(actorId, {
      customerId: activeCustomer.id,
      storeCode: code("opt-s1"),
      name: "启用门店",
      address: "测试路 11 号",
    });
    await createStore(actorId, {
      customerId: activeCustomer.id,
      storeCode: code("opt-s2"),
      name: "停用门店",
      address: "测试路 12 号",
    });
    const disabledStore = await listStores({ query: code("opt-s2") });
    await updateStore(actorId, disabledStore.stores[0].id, { status: "DISABLED" });
    await createStore(actorId, {
      customerId: disabledCustomer.id,
      storeCode: code("opt-s3"),
      name: "客户停用门店",
      address: "测试路 13 号",
    });
    await updateCustomer(actorId, disabledCustomer.id, { status: "DISABLED" });

    const storePage = await listStores({ query: prefix, customerId: activeCustomer.id, page: 1, pageSize: 1 });
    expect(storePage.total).toBe(2);
    expect(storePage.stores).toHaveLength(1);
    expect(storePage.stores[0].customer.id).toBe(activeCustomer.id);
    const disabledStores = await listStores({ query: prefix, status: "DISABLED" });
    expect(disabledStores.stores.map((store) => store.storeCode)).toEqual([code("OPT-S2")]);
    const disabledCustomerStores = await listStores({ query: prefix, customerId: disabledCustomer.id });
    expect(disabledCustomerStores.stores).toHaveLength(1);
    expect(disabledCustomerStores.stores[0]).toMatchObject({
      storeCode: code("OPT-S3"),
      status: "ACTIVE",
      customer: { id: disabledCustomer.id, status: "DISABLED" },
    });

    const activeCustomers = await listCustomerOptions({ query: prefix });
    expect(activeCustomers.customers.map((customer) => customer.id)).toEqual([activeCustomer.id]);
    const allCustomers = await listCustomerOptions({ query: prefix, includeDisabled: true });
    expect(allCustomers.customers).toHaveLength(2);

    const options = await listStoreOptions({ customerId: activeCustomer.id, query: prefix });
    expect(options.stores).toHaveLength(1);
    expect(options.stores[0]).toMatchObject({
      id: activeStore.id,
      customerId: activeCustomer.id,
      storeCode: code("OPT-S1"),
      address: "测试路 11 号",
    });
    expect(options.stores[0]).not.toHaveProperty("status");

    const disabledParentOptions = await listStoreOptions({ customerId: disabledCustomer.id, query: prefix });
    expect(disabledParentOptions.stores).toEqual([]);
  });

  it("enforces foreign keys and prevents deleting a customer that still has stores", async () => {
    const actorId = await createActor();
    const customer = await createCustomer(actorId, { customerCode: code("fk"), name: "外键客户" });
    const store = await createStore(actorId, {
      customerId: customer.id,
      storeCode: code("fk-store"),
      name: "外键门店",
      address: "测试路",
    });

    await expect(client.query(
      `INSERT INTO stores (id, customer_id, store_code, name, address, updated_at)
       VALUES ($1, $2, $3, '非法门店', '测试路', CURRENT_TIMESTAMP)`,
      [randomUUID(), randomUUID(), code("fk-bad")],
    )).rejects.toMatchObject({ code: "23503" });

    await expect(client.query("DELETE FROM customers WHERE id = $1", [customer.id]))
      .rejects.toMatchObject({ code: "23503" });
    const stillThere = await client.query("SELECT count(*)::int AS count FROM stores WHERE id = $1", [store.id]);
    expect(stillThere.rows[0].count).toBe(1);
  });
});

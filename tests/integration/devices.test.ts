import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  createCustomer,
  createStore,
  listStoreOptions,
  updateStore,
} from "../../src/modules/customers/service";
import {
  createDevice,
  listDevices,
  updateDevice,
} from "../../src/modules/devices/service";

const client = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `T2B${randomUUID().slice(0, 8).toUpperCase()}`;
let actorIds: string[] = [];

function code(label: string) {
  return `${prefix}-${label}`;
}

function serial(label: string) {
  return `${prefix}-SN-${label}`;
}

async function createActor(role = "ADMIN") {
  const id = randomUUID();
  await client.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, updated_at)
     VALUES ($1, $2, 'test-hash', '设备档案测试员', $3, NULL, 'ACTIVE', 0, CURRENT_TIMESTAMP)`,
    [id, `dev-test-${randomUUID()}`, role],
  );
  actorIds.push(id);
  return id;
}

async function createBase(actorId: string, suffix = "base") {
  const customer = await createCustomer(actorId, {
    customerCode: code(`cust-${suffix}`),
    name: `设备测试客户-${suffix}`,
  });
  const store = await createStore(actorId, {
    customerId: customer.id,
    storeCode: code(`store-${suffix}`),
    name: `设备测试门店-${suffix}`,
    address: `测试路 ${suffix} 号`,
  });
  return { customer, store };
}

function deviceInput(storeId: string, label: string, overrides: Record<string, unknown> = {}) {
  return {
    storeId,
    deviceCode: code(`dev-${label}`),
    serialNo: serial(label),
    brand: "测试品牌",
    productSeries: "自助收银 X 系列",
    model: "M-100",
    installedAt: "2026-01-10",
    warrantyStart: "2026-01-10",
    warrantyEnd: "2029-01-09",
    ...overrides,
  };
}

describe("device archive service", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await client.connect();
  });

  afterEach(async () => {
    if (actorIds.length > 0) {
      await client.query("DELETE FROM audit_logs WHERE actor_id = ANY($1::uuid[])", [actorIds]);
    }
    await client.query("DELETE FROM devices WHERE device_code LIKE $1 OR serial_no LIKE $1", [`${prefix}%`]);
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

  it("creates a normalized device under an existing store and audits it", async () => {
    const actorId = await createActor();
    const { customer, store } = await createBase(actorId);

    const device = await createDevice(actorId, {
      storeId: store.id,
      deviceCode: ` ${code("dev-01")} `,
      serialNo: ` ${serial("ABC-01").toLowerCase()} `,
      brand: " 测试品牌 ",
      productSeries: " 自助收银 X 系列 ",
      model: " M-100 ",
      installedAt: "2026-01-10",
      warrantyStart: "2026-01-10",
      warrantyEnd: "2029-01-09",
    });

    expect(device).toMatchObject({
      storeId: store.id,
      store: {
        id: store.id,
        storeCode: code("STORE-BASE"),
        name: "设备测试门店-base",
        customer: {
          id: customer.id,
          customerCode: code("CUST-BASE"),
          name: "设备测试客户-base",
          status: "ACTIVE",
        },
      },
      deviceCode: code("DEV-01"),
      serialNo: serial("ABC-01"),
      brand: "测试品牌",
      productSeries: "自助收银 X 系列",
      model: "M-100",
      installedAt: "2026-01-10",
      warrantyStart: "2026-01-10",
      warrantyEnd: "2029-01-09",
      status: "ACTIVE",
    });

    const audit = await client.query(
      `SELECT actor_id, action, entity_type, before_data, after_data
       FROM audit_logs WHERE entity_id = $1`,
      [device.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      actor_id: actorId,
      action: "DEVICE_CREATE",
      entity_type: "DEVICE",
      before_data: null,
    });
    expect(audit.rows[0].after_data).toMatchObject({
      storeId: store.id,
      deviceCode: code("DEV-01"),
      serialNo: serial("ABC-01"),
      productSeries: "自助收银 X 系列",
      installedAt: "2026-01-10",
      warrantyEnd: "2029-01-09",
      status: "ACTIVE",
    });

    await expect(createDevice(actorId, deviceInput(randomUUID(), "missing-store")))
      .rejects.toMatchObject({ status: 404, code: "STORE_NOT_FOUND" });
  });

  it("rejects duplicate normalized SNs and device codes at both service and database levels", async () => {
    const actorId = await createActor();
    const { store } = await createBase(actorId);
    const first = await createDevice(actorId, deviceInput(store.id, "dup-1"));

    await expect(createDevice(actorId, deviceInput(store.id, "dup-2", {
      serialNo: `  ${first.serialNo.toLowerCase()}  `,
    }))).rejects.toMatchObject({ status: 409, code: "SERIAL_NO_EXISTS" });

    await expect(createDevice(actorId, deviceInput(store.id, "dup-3", {
      deviceCode: first.deviceCode.toLowerCase(),
    }))).rejects.toMatchObject({ status: 409, code: "DEVICE_CODE_EXISTS" });

    const raceSerial = serial("RACE");
    const outcomes = await Promise.allSettled([
      createDevice(actorId, deviceInput(store.id, "race-a", { serialNo: raceSerial })),
      createDevice(actorId, deviceInput(store.id, "race-b", { serialNo: ` ${raceSerial.toLowerCase()} ` })),
    ]);
    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const rejected = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ status: 409, code: "SERIAL_NO_EXISTS" });

    const counts = await client.query(
      `SELECT
         count(*) FILTER (WHERE serial_no = $1)::int AS serial_count,
         count(*) FILTER (WHERE device_code = $2)::int AS code_count
       FROM devices WHERE device_code LIKE $3`,
      [first.serialNo, first.deviceCode, `${prefix}%`],
    );
    expect(counts.rows[0]).toEqual({ serial_count: 1, code_count: 1 });

    await expect(client.query(
      `INSERT INTO devices (id, store_id, device_code, serial_no, product_series, updated_at)
       VALUES ($1, $2, $3, $4, '直接写入', CURRENT_TIMESTAMP)`,
      [randomUUID(), store.id, code("DB-DUP"), first.serialNo],
    )).rejects.toMatchObject({ code: "23505" });

    await expect(client.query(
      `INSERT INTO devices (id, store_id, device_code, serial_no, product_series, updated_at)
       VALUES ($1, $2, $3, '  sn-lowercase  ', '直接写入', CURRENT_TIMESTAMP)`,
      [randomUUID(), store.id, code("DB-UN-NORMALIZED")],
    )).rejects.toMatchObject({ code: "23514" });

    const audits = await client.query(
      `SELECT count(*)::int AS count FROM audit_logs
       WHERE actor_id = $1 AND action = 'DEVICE_CREATE'`,
      [actorId],
    );
    expect(audits.rows[0].count).toBe(2);
  });

  it("updates device details, warranties and store migration with before/after audit", async () => {
    const actorId = await createActor();
    const { customer, store } = await createBase(actorId, "first");
    const secondStore = await createStore(actorId, {
      customerId: customer.id,
      storeCode: code("store-second"),
      name: "迁移目标门店",
      address: "迁移路 2 号",
    });
    const device = await createDevice(actorId, deviceInput(store.id, "move"));

    const updated = await updateDevice(actorId, device.id, {
      storeId: secondStore.id,
      productSeries: " 自助收银 Y 系列 ",
      model: "M-200",
      brand: "",
      installedAt: "",
      warrantyStart: "2027-01-01",
      warrantyEnd: "2028-12-31",
      status: "RETIRED",
    });
    expect(updated).toMatchObject({
      storeId: secondStore.id,
      store: {
        id: secondStore.id,
        storeCode: code("STORE-SECOND"),
        name: "迁移目标门店",
      },
      productSeries: "自助收银 Y 系列",
      model: "M-200",
      brand: null,
      installedAt: null,
      warrantyStart: "2027-01-01",
      warrantyEnd: "2028-12-31",
      status: "RETIRED",
    });

    const audit = await client.query(
      `SELECT before_data, after_data FROM audit_logs
       WHERE entity_id = $1 AND action = 'DEVICE_UPDATE'`,
      [device.id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0].before_data).toMatchObject({
      storeId: store.id,
      brand: "测试品牌",
      installedAt: "2026-01-10",
      warrantyStart: "2026-01-10",
      status: "ACTIVE",
    });
    expect(audit.rows[0].after_data).toMatchObject({
      storeId: secondStore.id,
      brand: null,
      installedAt: null,
      warrantyStart: "2027-01-01",
      warrantyEnd: "2028-12-31",
      status: "RETIRED",
    });

    await expect(updateDevice(actorId, randomUUID(), { model: "不存在" }))
      .rejects.toMatchObject({ status: 404, code: "DEVICE_NOT_FOUND" });
    await expect(updateDevice(actorId, device.id, { storeId: randomUUID() }))
      .rejects.toMatchObject({ status: 404, code: "STORE_NOT_FOUND" });
    await expect(updateDevice(actorId, device.id, { warrantyEnd: "2026-12-31" }))
      .rejects.toMatchObject({ status: 400, code: "INVALID_WARRANTY_RANGE" });
    await expect(updateDevice(actorId, device.id, { warrantyStart: "2029-01-01" }))
      .rejects.toMatchObject({ status: 400, code: "INVALID_WARRANTY_RANGE" });

    const audits = await client.query(
      `SELECT count(*)::int AS count FROM audit_logs
       WHERE entity_id = $1 AND action = 'DEVICE_UPDATE'`,
      [device.id],
    );
    expect(audits.rows[0].count).toBe(1);
  });

  it("rejects conflicting code or SN changes while allowing a device to keep its own identifiers", async () => {
    const actorId = await createActor();
    const { store } = await createBase(actorId);
    const first = await createDevice(actorId, deviceInput(store.id, "conflict-a"));
    const second = await createDevice(actorId, deviceInput(store.id, "conflict-b"));

    await expect(updateDevice(actorId, second.id, {
      serialNo: ` ${first.serialNo.toLowerCase()} `,
    })).rejects.toMatchObject({ status: 409, code: "SERIAL_NO_EXISTS" });
    await expect(updateDevice(actorId, second.id, {
      deviceCode: first.deviceCode.toLowerCase(),
    })).rejects.toMatchObject({ status: 409, code: "DEVICE_CODE_EXISTS" });

    const same = await updateDevice(actorId, second.id, {
      deviceCode: second.deviceCode,
      serialNo: second.serialNo,
      model: "自身更新",
    });
    expect(same).toMatchObject({
      deviceCode: second.deviceCode,
      serialNo: second.serialNo,
      model: "自身更新",
    });
  });

  it("deactivates and reactivates a device while excluding retired devices from active filters", async () => {
    const actorId = await createActor();
    const { store } = await createBase(actorId);
    const active = await createDevice(actorId, deviceInput(store.id, "status-active"));
    const retiring = await createDevice(actorId, deviceInput(store.id, "status-retiring"));

    const retired = await updateDevice(actorId, retiring.id, { status: "RETIRED" });
    expect(retired.status).toBe("RETIRED");

    const retiredList = await listDevices({ query: prefix, status: "RETIRED" });
    expect(retiredList.devices.map((device) => device.id)).toEqual([retiring.id]);
    const activeList = await listDevices({ query: prefix, status: "ACTIVE" });
    expect(activeList.devices.map((device) => device.id)).toEqual([active.id]);

    const reactivated = await updateDevice(actorId, retiring.id, { status: "ACTIVE" });
    expect(reactivated.status).toBe("ACTIVE");
    const activeAfter = await listDevices({ query: prefix, status: "ACTIVE" });
    expect(new Set(activeAfter.devices.map((device) => device.id))).toEqual(new Set([active.id, retiring.id]));

    const audits = await client.query(
      `SELECT count(*)::int AS count FROM audit_logs
       WHERE actor_id = $1 AND action = 'DEVICE_UPDATE'`,
      [actorId],
    );
    expect(audits.rows[0].count).toBe(2);
  });

  it("paginates and filters devices by search, store, customer and status on the server", async () => {
    const actorId = await createActor();
    const { customer: firstCustomer, store: firstStore } = await createBase(actorId, "filter-a");
    const secondStore = await createStore(actorId, {
      customerId: firstCustomer.id,
      storeCode: code("store-filter-b"),
      name: "分页二店",
      address: "分页路 2 号",
    });
    const { customer: otherCustomer, store: otherStore } = await createBase(actorId, "filter-c");

    for (let index = 1; index <= 5; index += 1) {
      const device = await createDevice(actorId, deviceInput(index % 2 === 0 ? secondStore.id : firstStore.id, `p${index}`, {
        productSeries: index === 3 ? "特殊系列" : "分页系列",
      }));
      if (index === 2) await updateDevice(actorId, device.id, { status: "RETIRED" });
    }
    await createDevice(actorId, deviceInput(otherStore.id, "p-other"));

    const firstPage = await listDevices({ query: prefix, page: 1, pageSize: 2 });
    expect(firstPage.total).toBe(6);
    expect(firstPage.page).toBe(1);
    expect(firstPage.pageSize).toBe(2);
    expect(firstPage.devices).toHaveLength(2);

    const lastPage = await listDevices({ query: prefix, page: 3, pageSize: 2 });
    expect(lastPage.devices).toHaveLength(2);

    const allIds = new Set<string>();
    for (let page = 1; page <= 3; page += 1) {
      const result = await listDevices({ query: prefix, page, pageSize: 2 });
      result.devices.forEach((device) => allIds.add(device.id));
    }
    expect(allIds.size).toBe(6);

    const disabled = await listDevices({ query: prefix, status: "RETIRED" });
    expect(disabled.total).toBe(1);
    expect(disabled.devices[0].serialNo).toBe(serial("P2"));

    const byStore = await listDevices({ query: prefix, storeId: secondStore.id });
    expect(byStore.total).toBe(2);
    expect(byStore.devices.every((device) => device.storeId === secondStore.id)).toBe(true);

    const byCustomer = await listDevices({ query: prefix, customerId: otherCustomer.id });
    expect(byCustomer.total).toBe(1);
    expect(byCustomer.devices[0].store.customer.id).toBe(otherCustomer.id);

    const bySeries = await listDevices({ query: "特殊系列" });
    expect(bySeries.total).toBe(1);
    expect(bySeries.devices[0].serialNo).toBe(serial("P3"));

    const byStoreName = await listDevices({ query: "分页二店" });
    expect(byStoreName.total).toBe(2);

    const bySerial = await listDevices({ query: serial("p1").toLowerCase() });
    expect(bySerial.total).toBe(1);
    expect(bySerial.devices[0].serialNo).toBe(serial("P1"));
  });

  it("supports disabled store options for device maintenance without changing active-only defaults", async () => {
    const actorId = await createActor();
    const { customer, store } = await createBase(actorId, "options");
    await updateStore(actorId, store.id, { status: "DISABLED" });

    const defaultOptions = await listStoreOptions({ customerId: customer.id });
    expect(defaultOptions.stores).toEqual([]);
    const archivedOptions = await listStoreOptions({ customerId: customer.id, includeDisabled: true });
    expect(archivedOptions.stores).toHaveLength(1);
    expect(archivedOptions.stores[0]).toMatchObject({
      id: store.id,
      storeCode: code("STORE-OPTIONS"),
      status: "DISABLED",
    });
  });

  it("enforces store and warranty constraints in the database", async () => {
    const actorId = await createActor();
    const { store } = await createBase(actorId, "constraints");
    const device = await createDevice(actorId, deviceInput(store.id, "constraints"));

    await expect(client.query(
      `INSERT INTO devices (id, store_id, device_code, serial_no, product_series, updated_at)
       VALUES ($1, $2, $3, $4, '外键测试', CURRENT_TIMESTAMP)`,
      [randomUUID(), randomUUID(), code("FK-BAD"), serial("FK-BAD")],
    )).rejects.toMatchObject({ code: "23503" });

    await expect(client.query(
      `INSERT INTO devices (id, store_id, device_code, serial_no, product_series, warranty_start, warranty_end, updated_at)
       VALUES ($1, $2, $3, $4, '保修测试', DATE '2027-01-01', DATE '2026-01-01', CURRENT_TIMESTAMP)`,
      [randomUUID(), store.id, code("RANGE-BAD"), serial("RANGE-BAD")],
    )).rejects.toMatchObject({ code: "23514" });

    await expect(client.query("DELETE FROM stores WHERE id = $1", [store.id]))
      .rejects.toMatchObject({ code: "23503" });
    const stillThere = await client.query("SELECT count(*)::int AS count FROM devices WHERE id = $1", [device.id]);
    expect(stillThere.rows[0].count).toBe(1);
  });
});

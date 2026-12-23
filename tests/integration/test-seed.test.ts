import { randomUUID } from "node:crypto";
import { verify } from "argon2";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { seedTestUsers, type TestSeedAccount } from "../../scripts/seed-test-users";

const client = new Client({ connectionString: process.env.DATABASE_URL });
const prefix = `seed-it-${randomUUID().slice(0, 8)}-`;
const password = "seed-integration-password";
const accounts: TestSeedAccount[] = [
  { username: `${prefix}admin`, name: "种子管理员", role: "ADMIN", workerType: null },
  { username: `${prefix}service`, name: "种子客服", role: "CUSTOMER_SERVICE", workerType: null },
  { username: `${prefix}warehouse`, name: "种子库管", role: "WAREHOUSE", workerType: null },
  { username: `${prefix}tech-in`, name: "种子内部维修", role: "TECHNICIAN", workerType: "INTERNAL" },
  { username: `${prefix}tech-out`, name: "种子外包维修", role: "TECHNICIAN", workerType: "OUTSOURCED" },
];

describe("test user seed", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await client.connect();
  });
  afterEach(async () => {
    await client.query("DELETE FROM users WHERE username LIKE $1", [`${prefix}%`]);
  });
  afterAll(async () => { await client.end(); });

  it("creates role-correct accounts once and is idempotent on repeat runs", async () => {
    const first = await seedTestUsers({
      connectionString: process.env.DATABASE_URL!,
      password,
      confirm: "test-only",
      accounts,
    });
    expect(first.created).toEqual(accounts.map((account) => account.username));
    expect(first.existing).toEqual([]);

    const rows = await client.query(
      `SELECT username, role, worker_type, status, password_hash
       FROM users WHERE username LIKE $1 ORDER BY username`,
      [`${prefix}%`],
    );
    expect(rows.rows).toHaveLength(accounts.length);
    for (const account of accounts) {
      const row = rows.rows.find((item) => item.username === account.username);
      expect(row).toMatchObject({
        role: account.role,
        worker_type: account.workerType,
        status: "ACTIVE",
      });
      expect(row.password_hash).not.toBe(password);
      expect(await verify(row.password_hash, password)).toBe(true);
    }

    const second = await seedTestUsers({
      connectionString: process.env.DATABASE_URL!,
      password,
      confirm: "test-only",
      accounts,
    });
    expect(second.created).toEqual([]);
    expect(second.existing).toEqual(accounts.map((account) => account.username));
    const count = await client.query(
      "SELECT count(*)::int AS count FROM users WHERE username LIKE $1",
      [`${prefix}%`],
    );
    expect(count.rows[0].count).toBe(accounts.length);
  });

  it("rejects a conflicting existing role without overwriting the account", async () => {
    const existing = accounts[0];
    await client.query(
      `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, updated_at)
       VALUES ($1, $2, 'test-hash', '既有库管', 'WAREHOUSE', NULL, 'ACTIVE', 0, CURRENT_TIMESTAMP)`,
      [randomUUID(), existing.username],
    );
    await expect(seedTestUsers({
      connectionString: process.env.DATABASE_URL!,
      password,
      confirm: "test-only",
      accounts: [existing],
    })).rejects.toThrow(/does not match/);
    const row = await client.query("SELECT role, worker_type FROM users WHERE username = $1", [existing.username]);
    expect(row.rows[0]).toEqual({ role: "WAREHOUSE", worker_type: null });
  });

  it("requires test confirmation before touching the database", async () => {
    await expect(seedTestUsers({
      connectionString: process.env.DATABASE_URL!,
      password,
      confirm: "",
      accounts,
    })).rejects.toThrow(/SEED_TEST_CONFIRM/);
  });
});

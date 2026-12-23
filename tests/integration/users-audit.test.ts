import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

const client = new Client({ connectionString: process.env.DATABASE_URL });

async function insertUser({
  id = randomUUID(),
  username = `test-${randomUUID()}`,
  role = "TECHNICIAN",
  workerType = "INTERNAL",
}: { id?: string; username?: string; role?: string; workerType?: string | null } = {}) {
  await client.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, updated_at)
     VALUES ($1, $2, 'test-hash', '测试用户', $3, $4, CURRENT_TIMESTAMP)`,
    [id, username, role, workerType],
  );
  return id;
}

describe("users and audit database constraints", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await client.connect();
  });
  beforeEach(async () => { await client.query("BEGIN"); });
  afterEach(async () => { await client.query("ROLLBACK"); });
  afterAll(async () => { await client.end(); });

  it("accepts an internal technician with an active default status", async () => {
    const id = await insertUser();
    const result = await client.query("SELECT role, worker_type, status FROM users WHERE id = $1", [id]);
    expect(result.rows[0]).toEqual({ role: "TECHNICIAN", worker_type: "INTERNAL", status: "ACTIVE" });
  });

  it("rejects duplicate usernames", async () => {
    const username = `test-${randomUUID()}`;
    await insertUser({ username });
    await expect(insertUser({ username })).rejects.toMatchObject({ code: "23505" });
  });

  it("rejects worker metadata on non-technician roles", async () => {
    await expect(insertUser({ role: "WAREHOUSE", workerType: "INTERNAL" })).rejects.toMatchObject({ code: "23514" });
  });

  it("requires worker metadata for technicians", async () => {
    await expect(insertUser({ workerType: null })).rejects.toMatchObject({ code: "23514" });
  });

  it("preserves audit logs and clears the actor when a user is deleted", async () => {
    const userId = await insertUser();
    const auditId = randomUUID();
    await client.query(
      `INSERT INTO audit_logs (id, actor_id, action, entity_type, entity_id, after_data)
       VALUES ($1, $2, 'TEST_ACTION', 'USER', $3, '{"ok":true}'::jsonb)`,
      [auditId, userId, userId],
    );
    await client.query("DELETE FROM users WHERE id = $1", [userId]);
    const result = await client.query("SELECT actor_id, action FROM audit_logs WHERE id = $1", [auditId]);
    expect(result.rows[0]).toEqual({ actor_id: null, action: "TEST_ACTION" });
  });
});

import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getSessionUser, hashPassword, invalidateUserSessions, verifyCredentials } from "../../src/modules/auth/service";
import { changeOwnPassword } from "../../src/modules/users/service";

const client = new Client({ connectionString: process.env.DATABASE_URL });
const password = "auth-integration-test-password";
const newPassword = "auth-integration-new-password";

async function createAuthUser(status = "ACTIVE") {
  const id = randomUUID();
  const username = `auth-integration-${randomUUID()}`;
  const passwordHash = await hashPassword(password);
  await client.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, updated_at)
     VALUES ($1, $2, $3, '认证测试用户', 'TECHNICIAN', 'INTERNAL', $4, 0, CURRENT_TIMESTAMP)`,
    [id, username, passwordHash, status],
  );
  return { id, username };
}

describe("authentication service", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await client.connect();
  });
  afterEach(async () => {
    await client.query("DELETE FROM users WHERE username LIKE 'auth-integration-%'");
  });
  afterAll(async () => { await client.end(); });

  it("verifies Argon2 credentials and records the login time", async () => {
    const { username } = await createAuthUser();
    const user = await verifyCredentials({ username, password });
    expect(user?.username).toBe(username);
    expect(user?.lastLoginAt).not.toBeNull();
  });

  it("rejects an incorrect password", async () => {
    const { username } = await createAuthUser();
    expect(await verifyCredentials({ username, password: `${password}-wrong` })).toBeNull();
  });

  it("rejects disabled accounts", async () => {
    const { id, username } = await createAuthUser("DISABLED");
    expect(await verifyCredentials({ username, password })).toBeNull();
    expect(await getSessionUser(id, 0)).toBeNull();
  });

  it("rejects an old session version immediately after invalidation", async () => {
    const { id } = await createAuthUser();
    expect((await getSessionUser(id, 0))?.id).toBe(id);
    await invalidateUserSessions(id);
    expect(await getSessionUser(id, 0)).toBeNull();
    expect((await getSessionUser(id, 1))?.id).toBe(id);
  });

  it("rejects an incorrect current password without changing credentials or writing audit", async () => {
    const { id, username } = await createAuthUser();
    await expect(changeOwnPassword(id, { currentPassword: `${password}-wrong`, newPassword }))
      .rejects.toMatchObject({ status: 400, code: "INVALID_CURRENT_PASSWORD" });
    expect((await getSessionUser(id, 0))?.id).toBe(id);
    expect((await verifyCredentials({ username, password }))?.id).toBe(id);
    const audit = await client.query(
      "SELECT id FROM audit_logs WHERE entity_id = $1 AND action = 'USER_CHANGE_PASSWORD'",
      [id],
    );
    expect(audit.rowCount).toBe(0);
  });

  it("changes own password, invalidates old sessions and audits without secrets", async () => {
    const { id, username } = await createAuthUser();
    const updated = await changeOwnPassword(id, { currentPassword: password, newPassword });
    expect(updated.sessionVersion).toBe(1);
    expect(await getSessionUser(id, 0)).toBeNull();
    expect((await getSessionUser(id, 1))?.id).toBe(id);
    expect(await verifyCredentials({ username, password })).toBeNull();
    expect((await verifyCredentials({ username, password: newPassword }))?.id).toBe(id);
    const audit = await client.query(
      `SELECT actor_id, action, before_data, after_data::text AS data
       FROM audit_logs WHERE entity_id = $1 AND action = 'USER_CHANGE_PASSWORD'`,
      [id],
    );
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({ actor_id: id, action: "USER_CHANGE_PASSWORD", before_data: null });
    expect(JSON.parse(audit.rows[0].data)).toEqual({ sessionVersion: 1 });
    expect(audit.rows[0].data).not.toMatch(/password|hash/i);
  });
});

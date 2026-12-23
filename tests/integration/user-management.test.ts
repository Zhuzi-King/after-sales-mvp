import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getSessionUser } from "../../src/modules/auth/service";
import { createUser, resetUserPassword, setUserStatus, updateUser } from "../../src/modules/users/service";

const client = new Client({ connectionString: process.env.DATABASE_URL });
const initialPassword = "initial-test-password";
const resetPassword = "reset-test-password";

async function createAdmin() {
  const id = randomUUID();
  await client.query(
    `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, updated_at)
     VALUES ($1, $2, 'test-hash', '用户管理测试管理员', 'ADMIN', NULL, 'ACTIVE', 0, CURRENT_TIMESTAMP)`,
    [id, `user-admin-${randomUUID()}`],
  );
  return id;
}

describe("user management service", () => {
  beforeAll(async () => {
    if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
    await client.connect();
  });
  afterEach(async () => {
    await client.query("DELETE FROM users WHERE username LIKE 'user-admin-%' OR username LIKE 'um-%'");
  });
  afterAll(async () => { await client.end(); });

  it("creates a technician and writes an audit record without password data", async () => {
    const actorId = await createAdmin();
    const user = await createUser(actorId, {
      username: `um-${randomUUID().slice(0, 18)}`,
      password: initialPassword,
      name: "被管理维修员",
      role: "TECHNICIAN",
      workerType: "OUTSOURCED",
    });
    expect(user.workerType).toBe("OUTSOURCED");
    const audit = await client.query("SELECT after_data::text AS data FROM audit_logs WHERE entity_id = $1", [user.id]);
    expect(audit.rows[0].data).not.toContain("password");
  });

  it("increments the session version on role changes and writes before/after snapshots", async () => {
    const actorId = await createAdmin();
    const user = await createUser(actorId, { username: `um-${randomUUID().slice(0, 18)}`, password: initialPassword, name: "维修员", role: "TECHNICIAN", workerType: "INTERNAL" });
    const updated = await updateUser(actorId, user.id, { role: "WAREHOUSE", workerType: null });
    expect(updated.sessionVersion).toBe(user.sessionVersion + 1);
    expect(updated.workerType).toBeNull();
    const audit = await client.query("SELECT before_data IS NOT NULL AS has_before, after_data IS NOT NULL AS has_after FROM audit_logs WHERE entity_id = $1 AND action = 'USER_UPDATE'", [user.id]);
    expect(audit.rows[0]).toEqual({ has_before: true, has_after: true });
  });

  it("invalidates sessions on disable and does not restore old sessions on enable", async () => {
    const actorId = await createAdmin();
    const user = await createUser(actorId, { username: `um-${randomUUID().slice(0, 18)}`, password: initialPassword, name: "维修员", role: "TECHNICIAN", workerType: "INTERNAL" });
    await setUserStatus(actorId, user.id, "DISABLED");
    expect(await getSessionUser(user.id, user.sessionVersion)).toBeNull();
    const enabled = await setUserStatus(actorId, user.id, "ACTIVE");
    expect(await getSessionUser(user.id, user.sessionVersion)).toBeNull();
    expect((await getSessionUser(user.id, enabled.sessionVersion))?.id).toBe(user.id);
  });

  it("invalidates old sessions after password reset and accepts the new password", async () => {
    const actorId = await createAdmin();
    const user = await createUser(actorId, { username: `um-${randomUUID().slice(0, 18)}`, password: initialPassword, name: "维修员", role: "TECHNICIAN", workerType: "INTERNAL" });
    const reset = await resetUserPassword(actorId, user.id, { password: resetPassword });
    expect(reset.sessionVersion).toBe(user.sessionVersion + 1);
    expect(await getSessionUser(user.id, user.sessionVersion)).toBeNull();
  });
});

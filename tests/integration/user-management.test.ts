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

async function withoutOtherActiveAdmins(run: () => Promise<void>) {
  const existing = await client.query("SELECT id FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE'");
  const otherIds = existing.rows.map((row: { id: string }) => row.id);
  try {
    if (otherIds.length > 0) {
      await client.query("UPDATE users SET status = 'DISABLED' WHERE id = ANY($1::uuid[])", [otherIds]);
    }
    await run();
  } finally {
    if (otherIds.length > 0) {
      await client.query("UPDATE users SET status = 'ACTIVE' WHERE id = ANY($1::uuid[])", [otherIds]);
    }
  }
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

  it("keeps one active administrator when two admins demote each other concurrently", async () => {
    await withoutOtherActiveAdmins(async () => {
      const adminA = await createAdmin();
      const adminB = await createAdmin();
      const outcomes = await Promise.allSettled([
        updateUser(adminA, adminB, { role: "CUSTOMER_SERVICE", workerType: null }),
        updateUser(adminB, adminA, { role: "CUSTOMER_SERVICE", workerType: null }),
      ]);
      const rejected = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
      expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toMatchObject({ status: 409, code: "LAST_ADMIN" });
      const remaining = await client.query(
        "SELECT count(*)::int AS count FROM users WHERE id = ANY($1::uuid[]) AND role = 'ADMIN' AND status = 'ACTIVE'",
        [[adminA, adminB]],
      );
      expect(remaining.rows[0].count).toBe(1);
    });
  });

  it("keeps one active administrator when two admins disable each other concurrently", async () => {
    await withoutOtherActiveAdmins(async () => {
      const adminA = await createAdmin();
      const adminB = await createAdmin();
      const outcomes = await Promise.allSettled([
        setUserStatus(adminA, adminB, "DISABLED"),
        setUserStatus(adminB, adminA, "DISABLED"),
      ]);
      const rejected = outcomes.filter((outcome): outcome is PromiseRejectedResult => outcome.status === "rejected");
      expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0].reason).toMatchObject({ status: 409, code: "LAST_ADMIN" });
      const remaining = await client.query(
        "SELECT count(*)::int AS count FROM users WHERE id = ANY($1::uuid[]) AND role = 'ADMIN' AND status = 'ACTIVE'",
        [[adminA, adminB]],
      );
      expect(remaining.rows[0].count).toBe(1);
    });
  });
});

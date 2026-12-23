import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { getSessionUser, hashPassword, invalidateUserSessions, verifyCredentials } from "../../src/modules/auth/service";

const client = new Client({ connectionString: process.env.DATABASE_URL });
const password = "auth-integration-test-password";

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
});

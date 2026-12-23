import { hash } from "argon2";
import { Client } from "pg";

const action = process.argv[2];
const password = process.env.AUTH_TEST_PASSWORD;
if (!password) throw new Error("AUTH_TEST_PASSWORD is required");
const client = new Client({ connectionString: process.env.DATABASE_URL });
await client.connect();
try {
  if (action === "create") {
    const passwordHash = await hash(password);
    await client.query(
      `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, updated_at)
       VALUES (gen_random_uuid(), 'auth-acceptance', $1, '认证验收员', 'ADMIN', NULL, 'ACTIVE', 0, CURRENT_TIMESTAMP)
       ON CONFLICT (username) DO UPDATE SET password_hash = $1, status = 'ACTIVE', session_version = users.session_version + 1`,
      [passwordHash],
    );
    console.log("Authentication fixture created");
  } else if (action === "remove") {
    await client.query("DELETE FROM users WHERE username = 'auth-acceptance'");
    console.log("Authentication fixture removed");
  } else {
    throw new Error("Use create or remove");
  }
} finally {
  await client.end();
}

import "dotenv/config";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { hash } from "argon2";
import { Client } from "pg";

export type SeedRole = "ADMIN" | "CUSTOMER_SERVICE" | "TECHNICIAN" | "WAREHOUSE";
export type SeedWorkerType = "INTERNAL" | "OUTSOURCED" | null;

export type TestSeedAccount = {
  username: string;
  name: string;
  role: SeedRole;
  workerType: SeedWorkerType;
};

export const TEST_SEED_ACCOUNTS: readonly TestSeedAccount[] = [
  { username: "test-admin", name: "测试管理员", role: "ADMIN", workerType: null },
  { username: "test-service", name: "测试客服", role: "CUSTOMER_SERVICE", workerType: null },
  { username: "test-warehouse", name: "测试库管", role: "WAREHOUSE", workerType: null },
  { username: "test-tech-internal", name: "内部维修测试员", role: "TECHNICIAN", workerType: "INTERNAL" },
  { username: "test-tech-outsourced", name: "外包维修测试员", role: "TECHNICIAN", workerType: "OUTSOURCED" },
];

export function validateSeedPassword(password: string | undefined) {
  if (typeof password !== "string" || password.length < 8 || password.length > 128) {
    throw new Error("SEED_TEST_PASSWORD must be between 8 and 128 characters");
  }
  return password;
}

export function assertSeedConfirmation(env: Record<string, string | undefined> = process.env) {
  if (env.NODE_ENV === "production" || env.APP_ENV === "production") {
    throw new Error("Refusing to seed test accounts in a production environment");
  }
  if (env.SEED_TEST_CONFIRM !== "test-only") {
    throw new Error("Set SEED_TEST_CONFIRM=test-only to confirm seeding test-only accounts");
  }
}

export function validateSeedAccount(account: TestSeedAccount) {
  if (!/^[a-z0-9._-]{3,32}$/.test(account.username)) {
    throw new Error(`Invalid seed username: ${account.username}`);
  }
  if (!account.name.trim() || account.name.length > 50) {
    throw new Error(`Invalid seed name for ${account.username}`);
  }
  if (account.role === "TECHNICIAN") {
    if (account.workerType !== "INTERNAL" && account.workerType !== "OUTSOURCED") {
      throw new Error(`Technician seed ${account.username} must be INTERNAL or OUTSOURCED`);
    }
  } else if (account.workerType !== null) {
    throw new Error(`Non-technician seed ${account.username} must not have a worker type`);
  }
}

export type SeedTestUsersOptions = {
  connectionString: string;
  password: string;
  confirm: string;
  accounts?: readonly TestSeedAccount[];
};

export async function seedTestUsers(options: SeedTestUsersOptions) {
  if (options.confirm !== "test-only") {
    throw new Error("Set SEED_TEST_CONFIRM=test-only to confirm seeding test-only accounts");
  }
  validateSeedPassword(options.password);
  const accounts = options.accounts ?? TEST_SEED_ACCOUNTS;
  const usernames = new Set<string>();
  for (const account of accounts) {
    validateSeedAccount(account);
    if (usernames.has(account.username)) {
      throw new Error(`Duplicate seed username: ${account.username}`);
    }
    usernames.add(account.username);
  }

  const client = new Client({ connectionString: options.connectionString });
  await client.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('after-sales-mvp:seed-test-users', 0::bigint))");
    const created: string[] = [];
    const existing: string[] = [];
    for (const account of accounts) {
      const result = await client.query(
        "SELECT role, worker_type FROM users WHERE username = $1",
        [account.username],
      );
      if (result.rowCount && result.rowCount > 0) {
        const row = result.rows[0] as { role: string; worker_type: string | null };
        if (row.role !== account.role || row.worker_type !== account.workerType) {
          throw new Error(`Existing user ${account.username} does not match the seed role or worker type`);
        }
        existing.push(account.username);
        continue;
      }
      const passwordHash = await hash(options.password);
      await client.query(
        `INSERT INTO users (id, username, password_hash, name, role, worker_type, status, session_version, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'ACTIVE', 0, CURRENT_TIMESTAMP)`,
        [randomUUID(), account.username, passwordHash, account.name, account.role, account.workerType],
      );
      created.push(account.username);
    }
    await client.query("COMMIT");
    return { created, existing };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
}

export async function runSeedCli(env: Record<string, string | undefined> = process.env) {
  assertSeedConfirmation(env);
  const password = validateSeedPassword(env.SEED_TEST_PASSWORD);
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const result = await seedTestUsers({
    connectionString: env.DATABASE_URL,
    password,
    confirm: env.SEED_TEST_CONFIRM ?? "",
  });
  console.log(`Test seed users ready: created=${result.created.length} existing=${result.existing.length}`);
  console.log(`Created: ${result.created.join(", ") || "none"}`);
  console.log(`Existing: ${result.existing.join(", ") || "none"}`);
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runSeedCli().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}

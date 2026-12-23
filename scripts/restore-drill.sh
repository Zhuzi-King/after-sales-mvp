#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.test.yml}"
POSTGRES_SERVICE="${POSTGRES_SERVICE:-postgres}"
MIGRATE_SERVICE="${MIGRATE_SERVICE:-migrate}"
SEED_PASSWORD_FILE="${SEED_PASSWORD_FILE:-/home/ccl/.after-sales-test-seed-password}"
DB_USER="after_sales"
RUN_ID="${RUN_ID:-$(date +%Y%m%d%H%M%S)_$$}"
SRC_DB="after_sales_drill_${RUN_ID}_src"
DST_DB="after_sales_drill_${RUN_ID}_dst"
DUMP_PATH="/tmp/${SRC_DB}.dump"

[ -f "$SEED_PASSWORD_FILE" ] || { echo "Seed password file not found: $SEED_PASSWORD_FILE" >&2; exit 1; }

POSTGRES_PASSWORD="$(docker compose -f "$COMPOSE_FILE" exec -T "$POSTGRES_SERVICE" printenv POSTGRES_PASSWORD | tr -d '\r\n')"
SEED_TEST_PASSWORD="$(cat "$SEED_PASSWORD_FILE")"
[ -n "$POSTGRES_PASSWORD" ] || { echo "POSTGRES_PASSWORD unavailable from postgres container" >&2; exit 1; }
[ -n "$SEED_TEST_PASSWORD" ] || { echo "SEED_TEST_PASSWORD file is empty" >&2; exit 1; }
export POSTGRES_PASSWORD SEED_TEST_PASSWORD

compose() {
  docker compose -f "$COMPOSE_FILE" "$@"
}

psql_admin() {
  local sql="$1"
  compose exec -T "$POSTGRES_SERVICE" sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d postgres -Atc "$1"' -- "$sql"
}

psql_db() {
  local db="$1" sql="$2"
  compose exec -T "$POSTGRES_SERVICE" sh -c 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$1" -Atc "$2"' -- "$db" "$sql"
}

run_in_migrate() {
  local db="$1"
  shift
  compose run --rm --no-deps -T \
    -e POSTGRES_PASSWORD \
    -e SEED_TEST_PASSWORD \
    -e SEED_TEST_CONFIRM=test-only \
    "$MIGRATE_SERVICE" \
    sh -c 'export DATABASE_URL="postgresql://after_sales:${POSTGRES_PASSWORD}@postgres:5432/$1"; shift; exec "$@"' \
    sh "$db" "$@"
}

cleanup() {
  set +e
  compose exec -T "$POSTGRES_SERVICE" rm -f "$DUMP_PATH" >/dev/null 2>&1
  psql_admin "DROP DATABASE IF EXISTS \"$SRC_DB\" WITH (FORCE);" >/dev/null 2>&1
  psql_admin "DROP DATABASE IF EXISTS \"$DST_DB\" WITH (FORCE);" >/dev/null 2>&1
}

trap cleanup EXIT

echo "[1/8] Creating empty drill databases: $SRC_DB and $DST_DB"
psql_admin "CREATE DATABASE \"$SRC_DB\" OWNER $DB_USER;"
psql_admin "CREATE DATABASE \"$DST_DB\" OWNER $DB_USER;"

SRC_TABLES_EMPTY="$(psql_db "$SRC_DB" "SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public';")"
[ "$SRC_TABLES_EMPTY" = "0" ] || { echo "Source drill DB is not empty" >&2; exit 1; }
echo "PASS: source drill DB starts with 0 public tables"

echo "[2/8] Applying Prisma migrations to empty source DB"
run_in_migrate "$SRC_DB" ./node_modules/.bin/prisma migrate deploy
run_in_migrate "$SRC_DB" ./node_modules/.bin/prisma migrate status
SRC_MIGRATIONS="$(psql_db "$SRC_DB" "SELECT count(*) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;")"
[ "$SRC_MIGRATIONS" = "4" ] || { echo "Expected 4 applied migrations, got $SRC_MIGRATIONS" >&2; exit 1; }
echo "PASS: 4 migrations applied to empty source DB"

echo "[3/8] Seeding source DB with test-only accounts"
run_in_migrate "$SRC_DB" node scripts/seed-test-users.ts
SRC_USERS="$(psql_db "$SRC_DB" "SELECT count(*) FROM users;")"
[ "$SRC_USERS" = "5" ] || { echo "Expected 5 seeded users, got $SRC_USERS" >&2; exit 1; }
SRC_ROLE_DIST="$(psql_db "$SRC_DB" "SELECT role || ':' || COALESCE(worker_type::text, 'NONE') || ':' || count(*) FROM users GROUP BY role, worker_type ORDER BY role, worker_type;")"
SRC_TABLE_COUNT="$(psql_db "$SRC_DB" "SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public';")"
echo "PASS: seeded users=5 tables=$SRC_TABLE_COUNT"
echo "$SRC_ROLE_DIST" | sed 's/^/ROLE_DIST: /'

echo "[4/8] Backing up source DB with pg_dump custom format"
compose exec -T "$POSTGRES_SERVICE" sh -c 'pg_dump -U "$POSTGRES_USER" -Fc -d "$1" -f "$2"' -- "$SRC_DB" "$DUMP_PATH"
compose exec -T "$POSTGRES_SERVICE" sh -c 'pg_restore --list "$1" >/dev/null' -- "$DUMP_PATH"
DUMP_SIZE="$(compose exec -T "$POSTGRES_SERVICE" stat -c%s "$DUMP_PATH" | tr -d '\r\n')"
DUMP_SHA="$(compose exec -T "$POSTGRES_SERVICE" sha256sum "$DUMP_PATH" | awk '{print $1}' | tr -d '\r\n')"
[ "$DUMP_SIZE" -gt 0 ] || { echo "Backup dump is empty" >&2; exit 1; }
echo "PASS: backup dump readable size_bytes=$DUMP_SIZE sha256=$DUMP_SHA"

echo "[5/8] Restoring backup into separate empty restore DB"
DST_TABLES_EMPTY="$(psql_db "$DST_DB" "SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public';")"
[ "$DST_TABLES_EMPTY" = "0" ] || { echo "Restore drill DB is not empty" >&2; exit 1; }
compose exec -T "$POSTGRES_SERVICE" sh -c 'pg_restore -U "$POSTGRES_USER" -d "$1" --no-owner --exit-on-error "$2"' -- "$DST_DB" "$DUMP_PATH"
DST_MIGRATIONS="$(psql_db "$DST_DB" "SELECT count(*) FROM \"_prisma_migrations\" WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL;")"
DST_USERS="$(psql_db "$DST_DB" "SELECT count(*) FROM users;")"
DST_ROLE_DIST="$(psql_db "$DST_DB" "SELECT role || ':' || COALESCE(worker_type::text, 'NONE') || ':' || count(*) FROM users GROUP BY role, worker_type ORDER BY role, worker_type;")"
DST_TABLE_COUNT="$(psql_db "$DST_DB" "SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public';")"
[ "$DST_MIGRATIONS" = "$SRC_MIGRATIONS" ] || { echo "Restored migration count mismatch" >&2; exit 1; }
[ "$DST_USERS" = "$SRC_USERS" ] || { echo "Restored user count mismatch" >&2; exit 1; }
[ "$DST_ROLE_DIST" = "$SRC_ROLE_DIST" ] || { echo "Restored role distribution mismatch" >&2; exit 1; }
[ "$DST_TABLE_COUNT" = "$SRC_TABLE_COUNT" ] || { echo "Restored table count mismatch" >&2; exit 1; }
echo "PASS: restored migrations=$DST_MIGRATIONS users=$DST_USERS tables=$DST_TABLE_COUNT role_distribution_matches=true"

echo "[6/8] Verifying restored DB with Prisma migrate status and integration suite"
run_in_migrate "$DST_DB" ./node_modules/.bin/prisma migrate status
run_in_migrate "$DST_DB" sh -c './node_modules/.bin/prisma generate && ./node_modules/.bin/vitest run tests/integration'
DST_SEED_ACTIVE="$(psql_db "$DST_DB" "SELECT count(*) FROM users WHERE username IN ('test-admin','test-service','test-warehouse','test-tech-internal','test-tech-outsourced') AND status = 'ACTIVE';")"
[ "$DST_SEED_ACTIVE" = "5" ] || { echo "Restored seed accounts not intact after integration tests" >&2; exit 1; }
echo "PASS: restored DB passes integration suite and keeps 5 active seed accounts"

echo "[7/8] Cleaning up drill databases and dump file"
trap - EXIT
cleanup
LEFTOVER_DBS="$(psql_admin "SELECT count(*) FROM pg_database WHERE datname LIKE 'after_sales_drill_%';")"
[ "$LEFTOVER_DBS" = "0" ] || { echo "Drill databases were not cleaned up" >&2; exit 1; }
if compose exec -T "$POSTGRES_SERVICE" test -e "$DUMP_PATH"; then
  echo "Drill dump file was not removed" >&2
  exit 1
fi
echo "PASS: drill databases and dump file removed"

echo "[8/8] RESTORE DRILL PASSED $SRC_DB -> $DST_DB"

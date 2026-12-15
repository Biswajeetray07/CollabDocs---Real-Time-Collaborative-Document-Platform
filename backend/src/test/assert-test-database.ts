import { env } from "../config/env.js";

/**
 * TEST-10: the single allowlist and safety check for every integration test that touches a
 * real database (previously copied into each *.integration.test.ts file).
 *
 * To allow a new test database, add its host here, nowhere else. Never add a production host.
 */

/**
 * Remote Neon endpoints (pooled and direct) whose `/neondb` database may be used by tests.
 * Only the dedicated Neon `test` branch: the development branch was removed from this list
 * (TEST-10), so integration tests can no longer delete or create data in dev. Point
 * TEST_DATABASE_URL at this branch (see .env.example).
 *
 * The `test` branch was recreated on 2026-12-16 (the previous one, ep-orange-tree-aytkynm8,
 * no longer exists); its compute is ep-proud-wildflower-ayc5w0wb. It must never expire.
 */
const VERIFIED_REMOTE_TEST_HOSTS = new Set([
  "ep-proud-wildflower-ayc5w0wb-pooler.c-5.us-east-2.aws.neon.tech",
  "ep-proud-wildflower-ayc5w0wb.c-5.us-east-2.aws.neon.tech",
]);
const VERIFIED_REMOTE_DB_NAME = "/neondb";

const VERIFIED_LOCAL_TEST_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);
const VERIFIED_LOCAL_DB_NAMES = new Set([
  "/neondb",
  "/collabdocs",
  "/collabdocs_test",
  "/test",
  "/dev",
]);

/**
 * Refuses to run unless the target is a verified development/test database. Call it in
 * `beforeAll` before any query. Never prints credentials (only host and database name).
 */
export function assertTestDatabaseSafety(): void {
  if (env.NODE_ENV === "production" || process.env.NODE_ENV === "production") {
    throw new Error(
      "Safety check failed: Refusing to run integration tests when NODE_ENV is 'production'",
    );
  }

  let dbUrl: URL;
  try {
    dbUrl = new URL(env.DATABASE_URL.trim());
  } catch {
    throw new Error("Safety check failed: DATABASE_URL is not a valid URL format");
  }

  if (dbUrl.protocol !== "postgresql:" && dbUrl.protocol !== "postgres:") {
    throw new Error(
      "Safety check failed: Integration tests require a PostgreSQL database connection",
    );
  }

  const hostname = dbUrl.hostname.toLowerCase();
  const pathname = dbUrl.pathname.toLowerCase();

  if (hostname.includes("prod") || pathname.includes("prod")) {
    throw new Error(
      `Safety check failed: Target database (${hostname}${pathname}) appears to be a production database. Refusing to run integration tests.`,
    );
  }

  const isVerifiedRemote =
    VERIFIED_REMOTE_TEST_HOSTS.has(hostname) && pathname === VERIFIED_REMOTE_DB_NAME;
  const isVerifiedLocal =
    VERIFIED_LOCAL_TEST_HOSTS.has(hostname) && VERIFIED_LOCAL_DB_NAMES.has(pathname);

  if (!isVerifiedRemote && !isVerifiedLocal) {
    throw new Error(
      `Safety check failed: Target database (${hostname}${pathname}) is not in the verified test database allowlist. Refusing execution.`,
    );
  }
}

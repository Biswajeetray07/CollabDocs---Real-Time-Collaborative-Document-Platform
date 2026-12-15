/**
 * TEST-11: Vitest setup file. Lets the test suite start without a `.env` (fresh clone, CI
 * without secrets) by filling in ONLY the variables that are still missing.
 *
 * Order matters: `.env` is loaded first, and dotenv never overwrites a variable that is already
 * set, so a developer's real values always win and are never shadowed by these defaults.
 *
 * None of these values can reach a real service:
 * - secrets are random per run (nothing secret is stored in source);
 * - mail settings are placeholders (no unit test sends mail; the email service is mocked);
 * - DATABASE_URL points at a reserved, unresolvable host (`.invalid`, RFC 2606), which every
 *   integration test's database-safety guard also rejects, so a missing `.env` fails loudly
 *   instead of touching any database.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";

// TEST-10: when a dedicated test database is configured, every test run uses it instead of
// the development DATABASE_URL. Unset or empty: behavior unchanged. This runs before any test
// file imports config/env.ts, and dotenv never overwrites an already-set variable.
const testDatabaseUrl = process.env.TEST_DATABASE_URL?.trim();
if (testDatabaseUrl) {
  process.env.DATABASE_URL = testDatabaseUrl;
}

const randomSecret = (): string => randomBytes(32).toString("hex");

const defaults: Record<string, string> = {
  DATABASE_URL: "postgresql://unit-tests:unused@unit-tests.invalid:5432/no_database",

  JWT_ACCESS_SECRET: randomSecret(),
  JWT_REFRESH_SECRET: randomSecret(),
  OTP_HMAC_SECRET: randomSecret(),

  MAIL_HOST: "localhost",
  MAIL_PORT: "2525",
  MAIL_SECURE: "false",
  MAIL_USER: "unit-tests",
  MAIL_PASS: "unit-tests",
  MAIL_FROM: "unit-tests@example.com",

  // SEC-01: suites call the auth routes many times from one address; the rate-limit tests
  // enable limiting explicitly on their own limiters.
  RATE_LIMIT_ENABLED: "false",
};

for (const [name, value] of Object.entries(defaults)) {
  if (process.env[name] === undefined || process.env[name] === "") {
    process.env[name] = value;
  }
}

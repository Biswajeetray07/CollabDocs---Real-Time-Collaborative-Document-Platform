import { randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { AppError } from "../errors/app.error.js";

const SALT_ROUNDS = 10;

/**
 * SEC-05: bcrypt only uses the first 72 bytes of the UTF-8 encoded password and silently
 * ignores the rest. New passwords are limited to this many bytes by the request validators
 * (auth.validator.ts); hashPassword enforces it again as a backstop.
 */
export const BCRYPT_MAX_PASSWORD_BYTES = 72;

/**
 * Thrown by hashPassword instead of creating a truncated hash. Validation should already have
 * rejected the password, so reaching this is a server-side fault: 500 with a generic message.
 */
export class PasswordHashInputError extends AppError {
  constructor() {
    super("Failed to process password", 500);
    this.name = "PasswordHashInputError";
  }
}

/**
 * Hashes a plaintext password using bcrypt with a standard cost factor.
 * Never creates a hash from a password longer than 72 UTF-8 bytes (SEC-05).
 */
export async function hashPassword(password: string): Promise<string> {
  if (bcrypt.truncates(password)) {
    throw new PasswordHashInputError();
  }
  return bcrypt.hash(password, SALT_ROUNDS);
}

/**
 * Compares a candidate plaintext password against a stored bcrypt hash.
 * Deliberately unchanged by SEC-05: any length is accepted, so accounts whose password was
 * longer than 72 bytes (hashed before the limit existed) can still sign in.
 */
export async function comparePassword(
  password: string,
  hash: string
): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// ─── SEC-06: equal bcrypt work for logins with an unknown email ──────────────

let dummyHashPromise: Promise<string> | null = null;

/**
 * The bcrypt hash used when a login names no existing account. Created once (memoized) from a
 * random secret that is never stored or exposed, with the same SALT_ROUNDS as real password
 * hashes, so it is a valid 60-character `$2b$` hash with the same cost. A malformed or shorter
 * string would make bcrypt.compare return false immediately, without the expensive work.
 * If creation ever fails, the memo is cleared so the next call retries; the failure still
 * propagates to the caller. Exported for tests.
 */
export function getDummyPasswordHash(): Promise<string> {
  if (!dummyHashPromise) {
    const pending = bcrypt.hash(randomBytes(32).toString("hex"), SALT_ROUNDS);
    dummyHashPromise = pending;
    pending.catch(() => {
      if (dummyHashPromise === pending) dummyHashPromise = null;
    });
  }
  return dummyHashPromise;
}

/**
 * Performs the same bcrypt comparison an existing account's login would, against the dummy
 * hash, so a login for a nonexistent email takes comparable time to a wrong password for an
 * existing one (SEC-06). Always resolves `false`; errors are not suppressed.
 */
export async function comparePasswordForMissingUser(password: string): Promise<false> {
  const dummyHash = await getDummyPasswordHash();
  await bcrypt.compare(password, dummyHash);
  return false;
}

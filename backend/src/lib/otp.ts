import crypto from "node:crypto";
import { env } from "../config/env.js";

/** What an OTP is for. Bound into its hash so a code from one flow never matches the other. */
export type OtpPurpose = "email-verification" | "password-reset";

/**
 * Generates a cryptographically secure 6-digit numeric OTP (100000 - 999999).
 */
export function generateOTP(): string {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * SEC-10: keyed hash of an OTP for database storage: HMAC-SHA-256 over "<purpose>:<otp>" with
 * the server-side OTP_HMAC_SECRET, as 64 lowercase hex characters. Without the secret, a
 * leaked hash cannot be reversed by trying all 900,000 codes (plain SHA-256 could).
 */
export function hashOTP(otp: string, purpose: OtpPurpose): string {
  return crypto
    .createHmac("sha256", env.OTP_HMAC_SECRET)
    .update(`${purpose}:${otp}`)
    .digest("hex");
}

const HEX_SHA256_DIGEST = /^[0-9a-f]{64}$/;

/**
 * Constant-time comparison of two hex SHA-256-sized digests. A malformed or wrong-length
 * stored value returns false (never throws).
 */
function digestsEqual(computedHex: string, storedHex: unknown): boolean {
  if (typeof storedHex !== "string" || !HEX_SHA256_DIGEST.test(storedHex)) {
    return false;
  }
  const computed = Buffer.from(computedHex, "hex");
  const stored = Buffer.from(storedHex, "hex");
  return computed.length === stored.length && crypto.timingSafeEqual(computed, stored);
}

/**
 * True when `otp` is the code behind `storedHash` for this purpose (constant-time). Only the
 * HMAC format is accepted; a pre-SEC-10 plain SHA-256 record never matches.
 */
export function otpMatches(otp: string, storedHash: string, purpose: OtpPurpose): boolean {
  return digestsEqual(hashOTP(otp, purpose), storedHash);
}

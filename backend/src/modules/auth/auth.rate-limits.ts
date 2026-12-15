import type { Request, Response } from "express";
import {
  rateLimit,
  clientIp,
  validatedEmail,
  type RateLimitMiddleware,
} from "../../middleware/rate-limit.middleware.js";

/**
 * SEC-01: rate limits for the auth routes.
 *
 * Two layers per public route:
 * - per client address, placed BEFORE validation, so malformed floods are counted too;
 * - per client address + email, placed AFTER validation (normalized email). Keying on the
 *   pair, never on the email alone, means an attacker cannot lock a real user out of their
 *   own account by burning that email's budget from elsewhere.
 * Every request counts, successful or not. Limits are identical for registered and unknown
 * emails, so a 429 says nothing about whether an account exists.
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

function byIp(req: Request): string {
  return clientIp(req);
}

function byIpAndEmail(req: Request, res: Response): string | null {
  const email = validatedEmail(res);
  return email === null ? null : `${clientIp(req)}|${email}`;
}

// login, verify, reset-password: guessing endpoints (passwords and codes)
export const loginIpLimit = rateLimit({
  name: "login:ip", windowMs: 15 * MINUTE_MS, max: 50, key: byIp,
});
export const loginEmailLimit = rateLimit({
  name: "login:ip+email", windowMs: 15 * MINUTE_MS, max: 10, key: byIpAndEmail,
});

export const verifyIpLimit = rateLimit({
  name: "verify:ip", windowMs: 15 * MINUTE_MS, max: 50, key: byIp,
});
export const verifyEmailLimit = rateLimit({
  name: "verify:ip+email", windowMs: 15 * MINUTE_MS, max: 10, key: byIpAndEmail,
});

export const resetPasswordIpLimit = rateLimit({
  name: "reset-password:ip", windowMs: 15 * MINUTE_MS, max: 50, key: byIp,
});
export const resetPasswordEmailLimit = rateLimit({
  name: "reset-password:ip+email", windowMs: 15 * MINUTE_MS, max: 10, key: byIpAndEmail,
});

// resend-verification, forgot-password: send email (the 60 s per-code cooldown in the
// repository also applies)
export const resendVerificationIpLimit = rateLimit({
  name: "resend-verification:ip", windowMs: HOUR_MS, max: 20, key: byIp,
});
export const resendVerificationEmailLimit = rateLimit({
  name: "resend-verification:ip+email", windowMs: HOUR_MS, max: 5, key: byIpAndEmail,
});

export const forgotPasswordIpLimit = rateLimit({
  name: "forgot-password:ip", windowMs: HOUR_MS, max: 20, key: byIp,
});
export const forgotPasswordEmailLimit = rateLimit({
  name: "forgot-password:ip+email", windowMs: HOUR_MS, max: 5, key: byIpAndEmail,
});

// register: creates accounts and sends email
export const registerIpLimit = rateLimit({
  name: "register:ip", windowMs: HOUR_MS, max: 5, key: byIp,
});

// change-password: authenticated, so keyed on the user (after authenticate)
export const changePasswordUserLimit = rateLimit({
  name: "change-password:user",
  windowMs: 15 * MINUTE_MS,
  max: 10,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

const ALL_AUTH_RATE_LIMITS: readonly RateLimitMiddleware[] = [
  loginIpLimit,
  loginEmailLimit,
  verifyIpLimit,
  verifyEmailLimit,
  resetPasswordIpLimit,
  resetPasswordEmailLimit,
  resendVerificationIpLimit,
  resendVerificationEmailLimit,
  forgotPasswordIpLimit,
  forgotPasswordEmailLimit,
  registerIpLimit,
  changePasswordUserLimit,
];

/** Clears every auth rate-limit window (tests only). */
export function resetAuthRateLimits(): void {
  for (const limit of ALL_AUTH_RATE_LIMITS) limit.limiter.reset();
}

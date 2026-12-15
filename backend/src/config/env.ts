import "dotenv/config";

import { z } from "zod";
import jwt, { type JwtPayload, type SignOptions } from "jsonwebtoken";

/** Bounds for access-token lifetime: limits how long a revoked/logged-out token stays usable. */
export const ACCESS_TOKEN_MIN_LIFETIME_SECONDS = 60;
export const ACCESS_TOKEN_MAX_LIFETIME_SECONDS = 60 * 60;

/**
 * Lifetime in seconds that jsonwebtoken itself derives from an `expiresIn` string
 * (e.g. "15m" -> 900; note a bare "3600" is milliseconds -> 3), or null if it rejects it.
 * Uses the same parser as real token signing, so validation can never disagree with it.
 */
export function jwtLifetimeSeconds(expiresIn: string): number | null {
  try {
    const probe = jwt.sign({}, "jwt-duration-probe-secret-not-used-for-auth", {
      expiresIn: expiresIn as SignOptions["expiresIn"],
    });
    const { exp, iat } = jwt.decode(probe) as JwtPayload;
    return typeof exp === "number" && typeof iat === "number" ? exp - iat : null;
  } catch {
    return null;
  }
}

/**
 * API-01: true when `value` is exactly a browser Origin: an http(s) scheme, a host and an
 * optional non-default port, nothing else. Requiring `new URL(value).origin === value`
 * rejects wildcards, "null", paths (including a trailing slash), queries, fragments,
 * credentials, uppercase hosts and explicit default ports, none of which a browser ever
 * sends in an Origin header, so such entries could never match and only hide mistakes.
 * `*` is rejected explicitly: the URL parser accepts it inside a hostname
 * ("https://*.example.com"), but CORS has no wildcard-subdomain matching.
 */
function isExactOrigin(value: string): boolean {
  if (value.includes("*")) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.origin === value;
  } catch {
    return false;
  }
}

/** SEC-09: shown at startup when two JWT secrets have the same value. */
export const JWT_SECRETS_DISTINCT_MESSAGE = "JWT secrets must be distinct";

/** SEC-03: shown at startup when NODE_ENV is missing or not one of the supported values. */
export const NODE_ENV_REQUIRED_MESSAGE =
  'NODE_ENV is required and must be one of: "development", "production", "test"';

export const envSchema = z.object({
  // SEC-03: no default. A missing value used to fall back to "development", silently turning
  // off production safeguards (Secure refresh cookie, hidden 500 messages, production CORS).
  NODE_ENV: z.enum(["development", "production", "test"], {
    message: NODE_ENV_REQUIRED_MESSAGE,
  }),

  PORT: z.coerce.number().int().positive().default(5000),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),

  JWT_ACCESS_SECRET: z
    .string()
    .min(32, "JWT_ACCESS_SECRET must be at least 32 characters long"),

  JWT_REFRESH_SECRET: z
    .string()
    .min(32, "JWT_REFRESH_SECRET must be at least 32 characters long"),

  // SEC-10: server-side key for HMAC-SHA-256 OTP hashes (never stored in the database)
  OTP_HMAC_SECRET: z
    .string()
    .min(32, "OTP_HMAC_SECRET must be at least 32 characters long"),

  JWT_ACCESS_EXPIRES_IN: z
    .string()
    .default("15m")
    .refine(
      (value) => {
        const seconds = jwtLifetimeSeconds(value);
        return (
          seconds !== null &&
          seconds >= ACCESS_TOKEN_MIN_LIFETIME_SECONDS &&
          seconds <= ACCESS_TOKEN_MAX_LIFETIME_SECONDS
        );
      },
      {
        message: `JWT_ACCESS_EXPIRES_IN must be a duration between ${ACCESS_TOKEN_MIN_LIFETIME_SECONDS}s and ${ACCESS_TOKEN_MAX_LIFETIME_SECONDS / 60}m (e.g. "15m"); a bare number is milliseconds`,
      },
    ),
  JWT_REFRESH_EXPIRES_IN: z.string().default("7d"),

  MAIL_HOST: z.string().min(1, "MAIL_HOST is required"),

  MAIL_PORT: z.coerce.number().int().positive(),

  MAIL_SECURE: z.enum(["true", "false"]).transform((value) => value === "true"),

  MAIL_USER: z.string().min(1, "MAIL_USER is required"),

  MAIL_PASS: z.string().min(1, "MAIL_PASS is required"),

  MAIL_FROM: z.string().email("MAIL_FROM must be a valid email address"),

  // API-01: REST CORS allowlist, comma-separated exact origins. Optional: when unset, see
  // config/cors.ts for the defaults. Any invalid entry (or an empty value) fails validation
  // instead of silently changing the policy.
  CORS_ALLOWED_ORIGINS: z
    .string()
    .optional()
    .transform((value, ctx) => {
      if (value === undefined) return undefined;

      const origins = value.split(",").map((entry) => entry.trim());
      const invalid = origins.filter((origin) => !isExactOrigin(origin));
      if (invalid.length > 0) {
        ctx.addIssue({
          code: "custom",
          message: `CORS_ALLOWED_ORIGINS must be a comma-separated list of exact origins such as "https://app.example.com" (scheme, host and optional port; no wildcard, path or trailing slash). Invalid entries: ${invalid.map((entry) => JSON.stringify(entry)).join(", ")}. Remove the variable to use the defaults.`,
        });
        return z.NEVER;
      }

      return [...new Set(origins)];
    }),
}).superRefine((config, ctx) => {
  // SEC-09: each token type must have its own secret, otherwise a token issued for one
  // purpose (e.g. a 7-day refresh token) verifies as another (e.g. an access token).
  // SEC-10: the OTP HMAC key must not reuse any JWT secret either.
  // (MAINT-01: the unused reset-token secret was removed; a leftover JWT_RESET_SECRET in .env is
  // simply ignored, like any other unknown variable.)
  const pairs = [
    ["JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET"],
    ["JWT_ACCESS_SECRET", "OTP_HMAC_SECRET"],
    ["JWT_REFRESH_SECRET", "OTP_HMAC_SECRET"],
  ] as const;

  for (const [first, second] of pairs) {
    if (config[first] === config[second]) {
      ctx.addIssue({
        code: "custom",
        path: [second],
        message: `${JWT_SECRETS_DISTINCT_MESSAGE}: ${second} must differ from ${first}`,
      });
    }
  }
});

export type Env = z.output<typeof envSchema>;

const parsedEnv = envSchema.safeParse(process.env);

if (!parsedEnv.success) {
  console.error(" Invalid environment variables:");
  console.error(JSON.stringify(parsedEnv.error.format(), null, 2));
  process.exit(1);
}

export const env = parsedEnv.data;

import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "dotenv";
import { envSchema } from "./env.js";

// CFG-01: backend/.env.example must document every required environment variable, and its
// values must never pass validation as-is (so it can never become a working configuration
// with publicly known secrets). Only the example file is read; the real .env is not.

const EXAMPLE_PATH = fileURLToPath(new URL("../../.env.example", import.meta.url));
const example = parse(readFileSync(EXAMPLE_PATH, "utf8"));

/**
 * Required keys, derived from the real schema rather than a copied list: a field is required
 * when it rejects `undefined` (fields with a default, `.optional()` or optional-then-transform
 * accept it). `.superRefine()` returns the same object schema, so `.shape` is available.
 */
const requiredKeys = Object.entries(envSchema.shape)
  .filter(([, fieldSchema]) => !fieldSchema.safeParse(undefined).success)
  .map(([key]) => key);

const SECRET_KEYS = [
  "JWT_ACCESS_SECRET",
  "JWT_REFRESH_SECRET",
  "OTP_HMAC_SECRET",
];

describe(".env.example stays in sync with the environment schema (CFG-01)", () => {
  it("derives a non-trivial set of required keys from the schema", () => {
    // Sanity check on the derivation itself (not a duplicate inventory)
    expect(requiredKeys.length).toBeGreaterThan(0);
    expect(requiredKeys).toEqual(expect.arrayContaining(SECRET_KEYS));
    expect(requiredKeys).not.toContain("PORT"); // has a default
    expect(requiredKeys).not.toContain("CORS_ALLOWED_ORIGINS"); // optional
  });

  it("documents every required key", () => {
    const missing = requiredKeys.filter((key) => !Object.hasOwn(example, key));

    expect(missing).toEqual([]);
  });

  it("does not validate as-is: the example can never be used as a working configuration", () => {
    const result = envSchema.safeParse(example);

    expect(result.success).toBe(false);
  });

  it("leaves every secret unusable: each of the three secrets fails validation", () => {
    const result = envSchema.safeParse(example);
    const failingKeys = new Set(
      (result.error?.issues ?? []).map((issue) => String(issue.path[0])),
    );

    for (const key of SECRET_KEYS) {
      expect(failingKeys.has(key), `${key} must not be a usable value`).toBe(true);
    }
  });

  it("keeps secret and credential values empty", () => {
    for (const key of [...SECRET_KEYS, "MAIL_USER", "MAIL_PASS"]) {
      expect(example[key], key).toBe("");
    }
  });
});

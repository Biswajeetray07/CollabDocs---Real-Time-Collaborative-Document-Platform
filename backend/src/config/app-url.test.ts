import { describe, it, expect } from "vitest";
import { envSchema } from "./env.js";
import { resolveAppUrl, DEVELOPMENT_APP_URL } from "./app-url.js";

// Valid baseline: every required variable present, so only APP_URL varies.
const BASE_ENV = {
  NODE_ENV: "test",
  DATABASE_URL: "postgresql://user:pass@localhost:5432/test",
  JWT_ACCESS_SECRET: "a".repeat(32),
  JWT_REFRESH_SECRET: "b".repeat(32),
  OTP_HMAC_SECRET: "d".repeat(32),
  MAIL_HOST: "smtp.example.com",
  MAIL_PORT: "587",
  MAIL_SECURE: "false",
  MAIL_USER: "user",
  MAIL_PASS: "pass",
  MAIL_FROM: "noreply@example.com",
};

describe("APP_URL validation", () => {
  it("is optional", () => {
    const result = envSchema.safeParse(BASE_ENV);

    expect(result.success).toBe(true);
    expect(result.success && result.data.APP_URL).toBeUndefined();
  });

  it.each(["https://app.example.com", "http://localhost:5173", "https://app.example.com:8443"])(
    "accepts the exact origin %s",
    (value) => {
      const result = envSchema.safeParse({ ...BASE_ENV, APP_URL: value });

      expect(result.success).toBe(true);
      expect(result.success && result.data.APP_URL).toBe(value);
    },
  );

  it.each([
    ["a trailing slash", "https://app.example.com/"],
    ["a path", "https://app.example.com/app"],
    ["a wildcard", "https://*.example.com"],
    ["no scheme", "app.example.com"],
    ["another scheme", "ftp://app.example.com"],
    ["an empty value", ""],
  ])("rejects %s", (_label, value) => {
    const result = envSchema.safeParse({ ...BASE_ENV, APP_URL: value });

    expect(result.success).toBe(false);
    expect(result.error?.issues.some((issue) => issue.path[0] === "APP_URL")).toBe(true);
  });
});

describe("resolveAppUrl", () => {
  it("uses APP_URL when set, in every environment", () => {
    for (const NODE_ENV of ["development", "production", "test"] as const) {
      expect(resolveAppUrl({ NODE_ENV, APP_URL: "https://app.example.com" })).toBe(
        "https://app.example.com",
      );
    }
  });

  it("defaults to the local Vite dev server outside production", () => {
    expect(resolveAppUrl({ NODE_ENV: "development", APP_URL: undefined })).toBe(DEVELOPMENT_APP_URL);
    expect(resolveAppUrl({ NODE_ENV: "test", APP_URL: undefined })).toBe("http://localhost:5173");
  });

  it("has no link in production without APP_URL (never a localhost link)", () => {
    expect(resolveAppUrl({ NODE_ENV: "production", APP_URL: undefined })).toBeNull();
  });
});

import { describe, it, expect } from "vitest";
import type { CorsOptions } from "cors";
import { envSchema, type Env } from "./env.js";
import { buildCorsOptions, resolveAllowedOrigins, DEVELOPMENT_CORS_ORIGINS } from "./cors.js";

// API-01: the REST CORS policy (pure) and the CORS_ALLOWED_ORIGINS environment validation.

/** A complete, valid environment apart from the variable under test. */
const BASE_ENV = {
  NODE_ENV: "development",
  DATABASE_URL: "postgresql://user:password@localhost:5432/collabdocs",
  JWT_ACCESS_SECRET: "a".repeat(32),
  JWT_REFRESH_SECRET: "b".repeat(32),
  OTP_HMAC_SECRET: "d".repeat(32),
  MAIL_HOST: "smtp.example.com",
  MAIL_PORT: "587",
  MAIL_SECURE: "false",
  MAIL_USER: "mailer",
  MAIL_PASS: "mail-password",
  MAIL_FROM: "noreply@example.com",
};

function parseEnv(corsAllowedOrigins?: string) {
  return envSchema.safeParse(
    corsAllowedOrigins === undefined
      ? BASE_ENV
      : { ...BASE_ENV, CORS_ALLOWED_ORIGINS: corsAllowedOrigins },
  );
}

function corsEnv(
  NODE_ENV: Env["NODE_ENV"],
  CORS_ALLOWED_ORIGINS?: string[],
): Pick<Env, "NODE_ENV" | "CORS_ALLOWED_ORIGINS"> {
  return { NODE_ENV, CORS_ALLOWED_ORIGINS };
}

/** Runs the cors `origin` callback the way the cors middleware does. */
function resolveOrigin(options: CorsOptions, requestOrigin: string | undefined) {
  const { origin } = options;
  if (typeof origin !== "function") {
    throw new Error("expected an origin callback");
  }
  return new Promise<unknown>((resolve, reject) => {
    origin(requestOrigin, (err, value) => (err ? reject(err) : resolve(value)));
  });
}

describe("CORS_ALLOWED_ORIGINS environment validation (API-01)", () => {
  it("is optional: unset leaves it undefined", () => {
    const result = parseEnv();

    expect(result.success).toBe(true);
    expect(result.data?.CORS_ALLOWED_ORIGINS).toBeUndefined();
  });

  it.each([
    ["https://app.example.com", ["https://app.example.com"]],
    ["http://localhost:5173", ["http://localhost:5173"]],
    ["http://[::1]:5173", ["http://[::1]:5173"]],
    [
      "https://app.example.com,http://localhost:3000",
      ["https://app.example.com", "http://localhost:3000"],
    ],
  ])("accepts %j as exact origins", (value, expected) => {
    const result = parseEnv(value);

    expect(result.success).toBe(true);
    expect(result.data?.CORS_ALLOWED_ORIGINS).toEqual(expected);
  });

  it("trims whitespace around each entry", () => {
    const result = parseEnv("  https://app.example.com ,\thttp://localhost:5173  ");

    expect(result.success).toBe(true);
    expect(result.data?.CORS_ALLOWED_ORIGINS).toEqual([
      "https://app.example.com",
      "http://localhost:5173",
    ]);
  });

  it("removes duplicate entries", () => {
    const result = parseEnv("https://app.example.com, https://app.example.com");

    expect(result.data?.CORS_ALLOWED_ORIGINS).toEqual(["https://app.example.com"]);
  });

  it.each([
    ["a wildcard", "*"],
    ["a wildcard subdomain", "https://*.example.com"],
    ["an empty value", ""],
    ["a whitespace-only value", "   "],
    ["a trailing slash", "https://app.example.com/"],
    ["a path", "https://app.example.com/app"],
    ["a query string", "https://app.example.com?x=1"],
    ["a fragment", "https://app.example.com#top"],
    ["credentials in the URL", "https://user:pass@app.example.com"],
    ["an explicit default port", "https://app.example.com:443"],
    ["an uppercase host", "https://APP.EXAMPLE.COM"],
    ["a missing scheme", "app.example.com"],
    ["a host and port without scheme", "localhost:5173"],
    ["the null origin", "null"],
    ["a non-http scheme", "ftp://files.example.com"],
    ["a file URL", "file:///etc/passwd"],
    ["an invalid URL", "not a url"],
    ["an empty entry from a trailing comma", "http://localhost:5173,"],
    ["an empty entry between commas", "http://localhost:5173,,https://app.example.com"],
  ])("rejects %s (%j)", (_label, value) => {
    const result = parseEnv(value);

    expect(result.success).toBe(false);
    const issue = result.error?.issues.find((i) => i.path[0] === "CORS_ALLOWED_ORIGINS");
    expect(issue?.message).toContain("CORS_ALLOWED_ORIGINS must be a comma-separated list");
  });

  it("fails the whole value when one entry is invalid instead of silently dropping it", () => {
    const result = parseEnv("https://app.example.com, *, http://localhost:5173");

    expect(result.success).toBe(false);
    const issue = result.error?.issues.find((i) => i.path[0] === "CORS_ALLOWED_ORIGINS");
    expect(issue?.message).toContain('"*"');
  });
});

describe("resolveAllowedOrigins / buildCorsOptions (API-01)", () => {
  const EXPLICIT = ["https://app.example.com", "https://staging.example.com"];

  it.each(["development", "test", "production"] as const)(
    "an explicit list is used exactly, in %s",
    (nodeEnv) => {
      expect(resolveAllowedOrigins(corsEnv(nodeEnv, EXPLICIT))).toEqual(EXPLICIT);
    },
  );

  it.each(["development", "test"] as const)(
    "unset outside production (%s) allows only the local Vite dev server origins",
    (nodeEnv) => {
      expect(resolveAllowedOrigins(corsEnv(nodeEnv))).toEqual([
        "http://localhost:5173",
        "http://127.0.0.1:5173",
      ]);
      expect(DEVELOPMENT_CORS_ORIGINS).toEqual(["http://localhost:5173", "http://127.0.0.1:5173"]);
    },
  );

  it("unset in production is same-origin only (origin: false)", () => {
    expect(resolveAllowedOrigins(corsEnv("production"))).toBe(false);
    expect(buildCorsOptions(corsEnv("production")).origin).toBe(false);
  });

  it("sets credentials, methods, headers, exposed headers and preflight cache", () => {
    const options = buildCorsOptions(corsEnv("development"));

    expect(options).toMatchObject({
      credentials: true,
      methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type", "Authorization"],
      exposedHeaders: ["Retry-After"],
      maxAge: 600,
    });
    // Standard cors preflight handling: answered by the middleware (204), not passed on
    expect(options.preflightContinue).toBeUndefined();
    expect(options.optionsSuccessStatus).toBeUndefined();
  });

  it("allows each listed origin with its exact value", async () => {
    const options = buildCorsOptions(corsEnv("production", EXPLICIT));

    await expect(resolveOrigin(options, "https://app.example.com")).resolves.toBe(
      "https://app.example.com",
    );
    await expect(resolveOrigin(options, "https://staging.example.com")).resolves.toBe(
      "https://staging.example.com",
    );
  });

  it.each([
    ["an untrusted origin", "https://evil.example"],
    ["the null origin", "null"],
    ["no Origin header", undefined],
    ["a different port", "http://localhost:5174"],
    ["a suffix attack", "http://localhost:5173.evil.example"],
    ["a trailing slash", "http://localhost:5173/"],
    ["a different scheme", "https://localhost:5173"],
    ["a different case", "HTTP://LOCALHOST:5173"],
  ])("never allows %s (%j), so no headers are added", async (_label, requestOrigin) => {
    const options = buildCorsOptions(corsEnv("development"));

    await expect(resolveOrigin(options, requestOrigin)).resolves.toBe(false);
  });

  it("never reflects arbitrary origins or uses a wildcard", () => {
    for (const config of [corsEnv("development"), corsEnv("production", EXPLICIT)]) {
      const { origin } = buildCorsOptions(config);
      expect(origin).not.toBe(true);
      expect(origin).not.toBe("*");
    }
  });
});

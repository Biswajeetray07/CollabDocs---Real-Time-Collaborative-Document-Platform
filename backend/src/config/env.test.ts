import { describe, it, expect } from "vitest";
import {
  envSchema,
  jwtLifetimeSeconds,
  ACCESS_TOKEN_MAX_LIFETIME_SECONDS,
  ACCESS_TOKEN_MIN_LIFETIME_SECONDS,
  NODE_ENV_REQUIRED_MESSAGE,
  JWT_SECRETS_DISTINCT_MESSAGE,
} from "./env.js";

// Valid baseline: every required variable present, so only JWT_ACCESS_EXPIRES_IN varies.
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

function parseAccessExpiry(value: string | undefined) {
  const input: Record<string, string> = { ...BASE_ENV };
  if (value !== undefined) input.JWT_ACCESS_EXPIRES_IN = value;
  return envSchema.safeParse(input);
}

describe("JWT_ACCESS_EXPIRES_IN validation (SEC-04 lifetime cap)", () => {
  it("defaults to 15m when unset", () => {
    const result = parseAccessExpiry(undefined);

    expect(result.success).toBe(true);
    expect(result.success && result.data.JWT_ACCESS_EXPIRES_IN).toBe("15m");
  });

  it.each(["15m", "1m", "60m", "1h", "30m", "900s", "60000"])(
    "accepts %s (within the allowed lifetime)",
    (value) => {
      expect(parseAccessExpiry(value).success).toBe(true);
    },
  );

  it.each([
    ["2h", "too long"],
    ["1d", "too long"],
    ["61m", "too long"],
    ["30s", "too short"],
    ["0", "zero"],
    ["-5m", "negative"],
    ["banana", "unparseable"],
    ["", "empty"],
    // jsonwebtoken reads a bare number string as milliseconds: "3600" is 3.6 seconds, not an hour
    ["3600", "bare number is milliseconds (~3s)"],
  ])("rejects %s (%s)", (value) => {
    const result = parseAccessExpiry(value);

    expect(result.success).toBe(false);
    expect(JSON.stringify(result.error?.issues)).toContain("JWT_ACCESS_EXPIRES_IN");
  });

  it("measures lifetime with jsonwebtoken's own duration semantics", () => {
    expect(jwtLifetimeSeconds("15m")).toBe(900);
    expect(jwtLifetimeSeconds("1h")).toBe(ACCESS_TOKEN_MAX_LIFETIME_SECONDS);
    expect(jwtLifetimeSeconds("60000")).toBe(ACCESS_TOKEN_MIN_LIFETIME_SECONDS);
    expect(jwtLifetimeSeconds("3600")).toBe(3);
    expect(jwtLifetimeSeconds("banana")).toBeNull();
  });
});

describe("NODE_ENV validation (SEC-03: required, no silent development default)", () => {
  /** BASE_ENV with NODE_ENV removed, or replaced by `value`. */
  function parseNodeEnv(value: string | undefined) {
    const input: Record<string, string> = { ...BASE_ENV };
    delete input.NODE_ENV;
    if (value !== undefined) input.NODE_ENV = value;
    return envSchema.safeParse(input);
  }

  function nodeEnvIssues(result: ReturnType<typeof parseNodeEnv>) {
    return (result.error?.issues ?? []).filter((issue) => issue.path[0] === "NODE_ENV");
  }

  it("fails when NODE_ENV is missing, with an issue on NODE_ENV saying it is required", () => {
    const result = parseNodeEnv(undefined);

    expect(result.success).toBe(false);
    const issues = nodeEnvIssues(result);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toBe(NODE_ENV_REQUIRED_MESSAGE);
    expect(issues[0]!.message).toContain("required");
  });

  it("a missing NODE_ENV never silently produces development", () => {
    const result = parseNodeEnv(undefined);

    expect(result.success).toBe(false);
    expect(result.data).toBeUndefined();
    // Only NODE_ENV is wrong: every other baseline variable is still valid
    expect(result.error?.issues.every((issue) => issue.path[0] === "NODE_ENV")).toBe(true);
  });

  it.each(["development", "production", "test"] as const)(
    "accepts an explicit %s and returns it unchanged",
    (value) => {
      const result = parseNodeEnv(value);

      expect(result.success).toBe(true);
      expect(result.success && result.data.NODE_ENV).toBe(value);
    },
  );

  it.each([
    ["prod", "abbreviation"],
    ["staging", "unsupported environment"],
    ["Production", "wrong case"],
    ["", "empty string"],
    [" production ", "whitespace-padded"],
    ["production\n", "trailing newline"],
  ])("rejects %j (%s) with the required-value message", (value) => {
    const result = parseNodeEnv(value);

    expect(result.success).toBe(false);
    const issues = nodeEnvIssues(result);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.message).toBe(NODE_ENV_REQUIRED_MESSAGE);
  });
});

describe("JWT secrets must be distinct (SEC-09)", () => {
  const SHARED = "s".repeat(40);

  function parseSecrets(overrides: Partial<Record<keyof typeof BASE_ENV, string>>) {
    return envSchema.safeParse({ ...BASE_ENV, ...overrides });
  }

  function secretIssues(result: ReturnType<typeof parseSecrets>) {
    return (result.error?.issues ?? []).filter((issue) =>
      issue.message.startsWith(JWT_SECRETS_DISTINCT_MESSAGE),
    );
  }

  it("accepts three distinct secrets (the baseline)", () => {
    const result = parseSecrets({});

    expect(result.success).toBe(true);
  });

  it("rejects identical access and refresh secrets", () => {
    const result = parseSecrets({ JWT_ACCESS_SECRET: SHARED, JWT_REFRESH_SECRET: SHARED });

    expect(result.success).toBe(false);
    const issues = secretIssues(result);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.path).toEqual(["JWT_REFRESH_SECRET"]);
    expect(issues[0]!.message).toBe(
      `${JWT_SECRETS_DISTINCT_MESSAGE}: JWT_REFRESH_SECRET must differ from JWT_ACCESS_SECRET`,
    );
  });

  it("reports every clash when all three secrets are identical", () => {
    const result = parseSecrets({
      JWT_ACCESS_SECRET: SHARED,
      JWT_REFRESH_SECRET: SHARED,
      OTP_HMAC_SECRET: SHARED,
    });

    expect(result.success).toBe(false);
    expect(secretIssues(result)).toHaveLength(3);
  });

  it("no longer requires JWT_RESET_SECRET, and ignores a leftover one (MAINT-01)", () => {
    expect(BASE_ENV).not.toHaveProperty("JWT_RESET_SECRET");
    expect(parseSecrets({}).success).toBe(true);

    // An old .env may still define it, even equal to another secret: it is ignored
    const result = envSchema.safeParse({
      ...BASE_ENV,
      JWT_RESET_SECRET: BASE_ENV.JWT_ACCESS_SECRET,
      JWT_RESET_EXPIRES_IN: "15m",
    });

    expect(result.success).toBe(true);
    expect(result.success && result.data).not.toHaveProperty("JWT_RESET_SECRET");
    expect(result.success && result.data).not.toHaveProperty("JWT_RESET_EXPIRES_IN");
  });

  it("keeps the minimum-length rule for each secret", () => {
    const result = parseSecrets({ JWT_ACCESS_SECRET: "too-short" });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      "JWT_ACCESS_SECRET must be at least 32 characters long",
    );
  });
});

describe("OTP_HMAC_SECRET (SEC-10)", () => {
  const SHARED = "s".repeat(40);

  function parseWith(overrides: Record<string, string | undefined>) {
    const input: Record<string, string> = { ...BASE_ENV };
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete input[key];
      else input[key] = value;
    }
    return envSchema.safeParse(input);
  }

  it("is required", () => {
    const result = parseWith({ OTP_HMAC_SECRET: undefined });

    expect(result.success).toBe(false);
    expect(result.error?.issues.some((issue) => issue.path[0] === "OTP_HMAC_SECRET")).toBe(true);
  });

  it("must be at least 32 characters long", () => {
    const result = parseWith({ OTP_HMAC_SECRET: "x".repeat(31) });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.message)).toContain(
      "OTP_HMAC_SECRET must be at least 32 characters long",
    );
  });

  it("accepts a distinct secret of 32+ characters and exposes it", () => {
    const result = parseWith({ OTP_HMAC_SECRET: "o".repeat(48) });

    expect(result.success).toBe(true);
    expect(result.success && result.data.OTP_HMAC_SECRET).toBe("o".repeat(48));
  });

  it.each(["JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET"] as const)(
    "must differ from %s",
    (jwtSecret) => {
      const result = parseWith({ [jwtSecret]: SHARED, OTP_HMAC_SECRET: SHARED });

      expect(result.success).toBe(false);
      const issues = (result.error?.issues ?? []).filter((issue) =>
        issue.message.startsWith(JWT_SECRETS_DISTINCT_MESSAGE),
      );
      expect(issues).toHaveLength(1);
      expect(issues[0]!.path).toEqual(["OTP_HMAC_SECRET"]);
      expect(issues[0]!.message).toContain(`OTP_HMAC_SECRET must differ from ${jwtSecret}`);
    },
  );
});

describe("Abuse protection settings (SEC-01)", () => {
  function parseWith(overrides: Record<string, string>) {
    return envSchema.safeParse({ ...BASE_ENV, ...overrides });
  }

  it("RATE_LIMIT_ENABLED defaults to on", () => {
    const result = envSchema.safeParse(BASE_ENV);

    expect(result.success).toBe(true);
    expect(result.success && result.data.RATE_LIMIT_ENABLED).toBe(true);
  });

  it.each([
    ["true", true],
    ["false", false],
  ] as const)("RATE_LIMIT_ENABLED=%s parses to %s", (value, expected) => {
    const result = parseWith({ RATE_LIMIT_ENABLED: value });

    expect(result.success).toBe(true);
    expect(result.success && result.data.RATE_LIMIT_ENABLED).toBe(expected);
  });

  it.each(["0", "no", "False", "off", ""])(
    "RATE_LIMIT_ENABLED rejects %j instead of silently disabling limits",
    (value) => {
      const result = parseWith({ RATE_LIMIT_ENABLED: value });

      expect(result.success).toBe(false);
      expect(result.error?.issues.some((issue) => issue.path[0] === "RATE_LIMIT_ENABLED")).toBe(true);
    },
  );

  it("TRUST_PROXY is unset by default (proxies not trusted)", () => {
    const result = envSchema.safeParse(BASE_ENV);

    expect(result.success).toBe(true);
    expect(result.success && result.data.TRUST_PROXY).toBeUndefined();
  });

  it.each([
    ["0", 0],
    ["1", 1],
    ["2", 2],
  ] as const)("TRUST_PROXY=%s parses to %d hops", (value, expected) => {
    const result = parseWith({ TRUST_PROXY: value });

    expect(result.success).toBe(true);
    expect(result.success && result.data.TRUST_PROXY).toBe(expected);
  });

  it.each(["true", "-1", "1.5", "11", "loopback"])("TRUST_PROXY rejects %j", (value) => {
    const result = parseWith({ TRUST_PROXY: value });

    expect(result.success).toBe(false);
    expect(result.error?.issues.some((issue) => issue.path[0] === "TRUST_PROXY")).toBe(true);
  });
});

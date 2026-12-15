import { describe, it, expect, vi, beforeEach } from "vitest";

const { createTransport, verify } = vi.hoisted(() => {
  const verify = vi.fn();
  return { verify, createTransport: vi.fn(() => ({ verify })) };
});

vi.mock("nodemailer", () => ({ default: { createTransport } }));

/**
 * The transporter is created while config.ts is evaluated, so load a fresh copy inside
 * each test: the createTransport call then happens (and is observed) during the test,
 * independent of module caching or mock-history resets between import and test time.
 */
async function loadMailConfig() {
  vi.resetModules();
  createTransport.mockClear();
  verify.mockClear();
  const config = await import("./config.js");
  const { env } = await import("../env.js");
  return { ...config, env };
}

describe("mail transporter configuration (REL-01)", () => {
  beforeEach(() => {
    createTransport.mockClear();
  });

  it("creates the SMTP transporter with explicit, bounded timeouts and the existing settings", async () => {
    const { env } = await loadMailConfig();

    expect(createTransport).toHaveBeenCalledTimes(1);
    expect(createTransport).toHaveBeenCalledWith({
      host: env.MAIL_HOST,
      port: env.MAIL_PORT,
      secure: env.MAIL_SECURE,
      auth: { user: env.MAIL_USER, pass: env.MAIL_PASS },
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 20_000,
    });
  });

  it("keeps startup verification skipped in the test environment", async () => {
    const { verifyTransporter, env } = await loadMailConfig();
    expect(env.NODE_ENV).toBe("test");

    await verifyTransporter();

    expect(verify).not.toHaveBeenCalled();
  });
});

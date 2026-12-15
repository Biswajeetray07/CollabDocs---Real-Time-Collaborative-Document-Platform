import { describe, it, expect, vi, afterEach } from "vitest";
import type { Request, Response } from "express";
import { rateLimit, clientIp, validatedEmail } from "./rate-limit.middleware.js";
import { TooManyRequestsError } from "../errors/app.error.js";
import { logger } from "../lib/logger.js";
import { env } from "../config/env.js";

// SEC-01: the rate-limit middleware in isolation (no HTTP server). The over-HTTP behavior
// (429 status, Retry-After header, route wiring) is covered by auth.rate-limit.routes.test.ts.

function makeReq(ip = "203.0.113.7"): Request {
  return { ip, method: "POST", path: "/login", socket: { remoteAddress: ip } } as unknown as Request;
}

function makeRes(body?: unknown): Response {
  return { locals: { body } } as unknown as Response;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("rateLimit middleware (SEC-01)", () => {
  it("calls next() with no error while under the limit", () => {
    const limit = rateLimit({ name: "t", windowMs: 60_000, max: 2, key: () => "k", enabled: true });
    const next = vi.fn();

    limit(makeReq(), makeRes(), next);
    limit(makeReq(), makeRes(), next);

    expect(next).toHaveBeenCalledTimes(2);
    expect(next.mock.calls.every((call) => call.length === 0)).toBe(true);
  });

  it("passes a TooManyRequestsError carrying the retry delay once over the limit", () => {
    vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const limit = rateLimit({ name: "t", windowMs: 60_000, max: 1, key: () => "k", enabled: true });
    const next = vi.fn();

    limit(makeReq(), makeRes(), next);
    limit(makeReq(), makeRes(), next);

    const error = next.mock.calls[1]![0];
    expect(error).toBeInstanceOf(TooManyRequestsError);
    expect(error.statusCode).toBe(429);
    expect(error.message).toBe("Too many requests. Please try again later.");
    expect(error.retryAfterSeconds).toBe(60);
  });

  it("logs the limiter name but never the key (which can hold an email or IP)", () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const limit = rateLimit({
      name: "login:ip+email",
      windowMs: 60_000,
      max: 1,
      key: () => "203.0.113.7|victim@example.com",
      enabled: true,
    });
    const next = vi.fn();

    limit(makeReq(), makeRes(), next);
    limit(makeReq(), makeRes(), next);

    expect(warn).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(warn.mock.calls[0]);
    expect(logged).toContain("login:ip+email");
    expect(logged).not.toContain("victim@example.com");
    expect(logged).not.toContain("203.0.113.7");
  });

  it("skips counting when the key function returns null", () => {
    const limit = rateLimit({ name: "t", windowMs: 60_000, max: 1, key: () => null, enabled: true });
    const next = vi.fn();

    for (let i = 0; i < 5; i++) limit(makeReq(), makeRes(), next);

    expect(next.mock.calls.every((call) => call.length === 0)).toBe(true);
    expect(limit.limiter.size).toBe(0);
  });

  it("does nothing when disabled", () => {
    const limit = rateLimit({ name: "t", windowMs: 60_000, max: 1, key: () => "k", enabled: false });
    const next = vi.fn();

    for (let i = 0; i < 5; i++) limit(makeReq(), makeRes(), next);

    expect(next.mock.calls.every((call) => call.length === 0)).toBe(true);
    expect(limit.limiter.size).toBe(0);
  });

  it("follows RATE_LIMIT_ENABLED when not overridden (off in the test setup)", () => {
    expect(env.RATE_LIMIT_ENABLED).toBe(false);
    const limit = rateLimit({ name: "t", windowMs: 60_000, max: 1, key: () => "k" });
    const next = vi.fn();

    for (let i = 0; i < 3; i++) limit(makeReq(), makeRes(), next);

    expect(next.mock.calls.every((call) => call.length === 0)).toBe(true);
  });
});

describe("rate-limit key helpers", () => {
  it("clientIp uses req.ip, then the socket address", () => {
    expect(clientIp(makeReq("198.51.100.1"))).toBe("198.51.100.1");
    expect(
      clientIp({ ip: undefined, socket: { remoteAddress: "198.51.100.2" } } as unknown as Request),
    ).toBe("198.51.100.2");
    expect(clientIp({ ip: undefined, socket: {} } as unknown as Request)).toBe("unknown");
  });

  it("validatedEmail reads the validated body, or null", () => {
    expect(validatedEmail(makeRes({ email: "user@example.com" }))).toBe("user@example.com");
    expect(validatedEmail(makeRes({}))).toBeNull();
    expect(validatedEmail(makeRes(undefined))).toBeNull();
    expect(validatedEmail(makeRes({ email: 42 }))).toBeNull();
  });
});

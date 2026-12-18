import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { logger } from "../../lib/logger.js";
import { authRepository } from "./auth.repository.js";
import { resetAuthRateLimits } from "./auth.rate-limits.js";
import type { User } from "../../generated/prisma/client.js";

// SEC-01 over HTTP: the real app, routes, rate-limit middleware, validation, controller,
// AuthService and error handler. Rate limiting is switched ON for this file only (the shared
// test setup turns it off). Mocked: Prisma's user lookup (authenticate), the auth repository,
// email delivery and socket disconnection, so no database or mail server is needed.

vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return {
    ...actual,
    env: { ...actual.env, RATE_LIMIT_ENABLED: true, TRUST_PROXY: undefined },
  };
});

vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("./auth.repository.js", () => ({
  authRepository: {
    findUserByEmail: vi.fn(),
    findPendingRegistrationByTokenHash: vi.fn(),
    rotatePendingRegistrationCode: vi.fn(),
    findUserWithLatestPasswordReset: vi.fn(),
    issuePasswordResetOtp: vi.fn(),
  },
}));

vi.mock("../../service/email/email.service.js", () => ({
  emailService: {
    sendVerificationOTP: vi.fn(),
    sendPasswordResetOTP: vi.fn(),
  },
}));

vi.mock("./auth.socket-emitter.js", () => ({
  authSocketEmitter: { disconnectUserSockets: vi.fn() },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockRepo = vi.mocked(authRepository);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const TOO_MANY = "Too many requests. Please try again later.";

/** Well-formed registration tokens (43 base64url characters). */
const TOKEN_A = "a".repeat(43);
const TOKEN_B = "b".repeat(43);

function makeUser(overrides: Partial<User> = {}): User {
  const created = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return {
    id: USER_ID,
    email: "member@example.com",
    passwordHash: "$2b$10$placeholder",
    name: "Test User",
    isEmailVerified: true,
    tokenVersion: 0,
    verifiedAt: created,
    createdAt: created,
    updatedAt: created,
    ...overrides,
  };
}

let server: http.Server;
let baseUrl: string;

interface JsonResponse {
  status: number;
  retryAfter: string | null;
  body: { error?: { message?: string; statusCode?: number } };
}

async function send(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<JsonResponse> {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return {
    status: res.status,
    retryAfter: res.headers.get("retry-after"),
    body: (await res.json()) as JsonResponse["body"],
  };
}

async function sendTimes(
  times: number,
  ...args: Parameters<typeof send>
): Promise<JsonResponse[]> {
  const results: JsonResponse[] = [];
  for (let i = 0; i < times; i++) results.push(await send(...args));
  return results;
}

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      baseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  resetAuthRateLimits();
  vi.spyOn(logger, "warn").mockImplementation(() => undefined);
  mockRepo.findUserByEmail.mockResolvedValue(null);
  // No sign-up behind the token: verify and resend-verification answer 404.
  // No account: reset-password answers 400 "Invalid or expired".
  mockRepo.findPendingRegistrationByTokenHash.mockResolvedValue(null);
  mockRepo.rotatePendingRegistrationCode.mockResolvedValue({ status: "NOT_FOUND" });
  mockRepo.findUserWithLatestPasswordReset.mockResolvedValue(null);
  mockRepo.issuePasswordResetOtp.mockResolvedValue({ status: "ISSUED" });
});

describe("SEC-01 auth rate limits over HTTP", { timeout: 30_000 }, () => {
  it("login: 10 attempts per address+email per 15 minutes, then 429 with Retry-After", async () => {
    const credentials = { email: "target@example.com", password: "wrong-password-1" };

    const allowed = await sendTimes(10, "POST", "/api/auth/login", credentials);
    expect(allowed.map((r) => r.status)).toEqual(Array(10).fill(401));

    const limited = await send("POST", "/api/auth/login", credentials);
    expect(limited.status).toBe(429);
    expect(limited.body.error).toEqual({ message: TOO_MANY, statusCode: 429 });
    expect(Number(limited.retryAfter)).toBeGreaterThan(0);
    expect(Number(limited.retryAfter)).toBeLessThanOrEqual(15 * 60);
  });

  it("login: the per-email limit is per address+email, so other emails still get through", async () => {
    await sendTimes(10, "POST", "/api/auth/login", { email: "a@example.com", password: "x" });
    expect((await send("POST", "/api/auth/login", { email: "a@example.com", password: "x" })).status).toBe(429);

    // Same address, another email: still evaluated normally
    expect((await send("POST", "/api/auth/login", { email: "b@example.com", password: "x" })).status).toBe(401);
  });

  it("login: the email key is the normalized address (case and spaces do not reset it)", async () => {
    await sendTimes(10, "POST", "/api/auth/login", { email: "Case@Example.com", password: "x" });

    const limited = await send("POST", "/api/auth/login", { email: "  case@example.COM ", password: "x" });
    expect(limited.status).toBe(429);
  });

  it("register: 5 per address per hour, counted before validation", async () => {
    mockRepo.findUserByEmail.mockResolvedValue(makeUser()); // existing verified account: 409

    const allowed = await sendTimes(5, "POST", "/api/auth/register", {
      email: "member@example.com",
      password: "a-valid-password",
      name: "Member",
    });
    expect(allowed.map((r) => r.status)).toEqual(Array(5).fill(409));

    // A different email and even an invalid body are refused: the limit is per address
    expect((await send("POST", "/api/auth/register", { email: "new@example.com", password: "a-valid-password" })).status).toBe(429);
    expect((await send("POST", "/api/auth/register", { nonsense: true })).status).toBe(429);
  });

  it("forgot-password: registered and unknown emails hit the same limit (no enumeration)", async () => {
    mockRepo.findUserByEmail.mockImplementation(async (email: string) =>
      email === "member@example.com" ? makeUser() : null,
    );

    const registered = await sendTimes(5, "POST", "/api/auth/forgot-password", { email: "member@example.com" });
    const unknown = await sendTimes(5, "POST", "/api/auth/forgot-password", { email: "nobody@example.com" });
    expect(registered.map((r) => r.status)).toEqual(Array(5).fill(200));
    expect(unknown.map((r) => r.status)).toEqual(Array(5).fill(200));

    const registeredLimited = await send("POST", "/api/auth/forgot-password", { email: "member@example.com" });
    const unknownLimited = await send("POST", "/api/auth/forgot-password", { email: "nobody@example.com" });
    expect(registeredLimited.status).toBe(429);
    expect(unknownLimited.status).toBe(429);
    expect(registeredLimited.body).toEqual(unknownLimited.body);
  });

  it("resend-verification: 5 per address+registration token per hour", async () => {
    const allowed = await sendTimes(5, "POST", "/api/auth/resend-verification", { registrationToken: TOKEN_A });
    expect(allowed.map((r) => r.status)).toEqual(Array(5).fill(404));

    expect((await send("POST", "/api/auth/resend-verification", { registrationToken: TOKEN_A })).status).toBe(429);

    // Same address, another sign-up: still evaluated normally
    expect((await send("POST", "/api/auth/resend-verification", { registrationToken: TOKEN_B })).status).toBe(404);
  });

  it("verify: 10 per address+registration token per 15 minutes", async () => {
    const verifyBody = { registrationToken: TOKEN_A, otp: "123456" };
    const verify = await sendTimes(10, "POST", "/api/auth/verify", verifyBody);
    expect(verify.map((r) => r.status)).toEqual(Array(10).fill(404));
    expect((await send("POST", "/api/auth/verify", verifyBody)).status).toBe(429);

    expect((await send("POST", "/api/auth/verify", { registrationToken: TOKEN_B, otp: "123456" })).status).toBe(404);
  });

  it("reset-password: 10 per address+email per 15 minutes", async () => {

    const resetBody = { email: "member@example.com", otp: "123456", newPassword: "a-new-valid-password" };
    const reset = await sendTimes(10, "POST", "/api/auth/reset-password", resetBody);
    expect(reset.every((r) => r.status === 400)).toBe(true);
    expect((await send("POST", "/api/auth/reset-password", resetBody)).status).toBe(429);
  });

  it("change-password: 10 per user per 15 minutes, counted after authentication", async () => {
    mockFindUser.mockResolvedValue(makeUser());
    const token = signAccessToken({ userId: USER_ID, tv: 0 });
    const auth = { Authorization: `Bearer ${token}` };

    // Invalid bodies (400) still count: the limit runs before validation
    const allowed = await sendTimes(10, "PATCH", "/api/auth/change-password", {}, auth);
    expect(allowed.map((r) => r.status)).toEqual(Array(10).fill(400));

    expect((await send("PATCH", "/api/auth/change-password", {}, auth)).status).toBe(429);

    // Unauthenticated requests are rejected by authenticate (401), not counted against the user
    expect((await send("PATCH", "/api/auth/change-password", {})).status).toBe(401);
  });

  it("a spoofed X-Forwarded-For does not escape the limit while TRUST_PROXY is unset", async () => {
    mockRepo.findUserByEmail.mockResolvedValue(makeUser());
    const body = { email: "member@example.com", password: "a-valid-password", name: "Member" };

    for (let i = 0; i < 5; i++) {
      await send("POST", "/api/auth/register", body, { "X-Forwarded-For": `198.51.100.${i}` });
    }

    const limited = await send("POST", "/api/auth/register", body, { "X-Forwarded-For": "198.51.100.99" });
    expect(limited.status).toBe(429);
  });

  it("refresh and logout are not rate limited", async () => {
    // No cookie: refresh is a plain 401 and logout a 200, every time (more than any limit)
    const refresh = await sendTimes(60, "POST", "/api/auth/refresh");
    expect(refresh.every((r) => r.status === 401)).toBe(true);

    const logout = await sendTimes(60, "POST", "/api/auth/logout");
    expect(logout.every((r) => r.status === 200)).toBe(true);
  });
});

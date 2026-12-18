import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import type http from "node:http";
import jwt from "jsonwebtoken";
import app from "../../app.js";
import { env } from "../../config/env.js";
import { authRepository } from "./auth.repository.js";
import { hashToken, verifyAccessToken, verifyRefreshToken } from "../../lib/jwt.js";
import { hashPassword } from "../../lib/password.js";
import { hashOTP } from "../../lib/otp.js";
import { ServiceUnavailableError } from "../../errors/app.error.js";
import { emailService } from "../../service/email/email.service.js";
import { logger } from "../../lib/logger.js";
import type { Session, User } from "../../generated/prisma/client.js";

// Real HTTP stack (routes, controller, AuthService, error handler).
// Only persistence and email delivery are mocked.
vi.mock("./auth.repository.js", () => ({
  authRepository: {
    findSessionByTokenHash: vi.fn(),
    revokeAllUserSessions: vi.fn(),
    rotateSession: vi.fn(),
    revokeSessionByTokenHash: vi.fn(),
    findUserByEmail: vi.fn(),
    createSession: vi.fn(),
    createPendingRegistration: vi.fn(),
    findPendingRegistrationByTokenHash: vi.fn(),
    claimPendingRegistrationAttempt: vi.fn(),
    completePendingRegistration: vi.fn(),
    issuePasswordResetOtp: vi.fn(),
  },
}));

vi.mock("../../service/email/email.service.js", () => ({
  emailService: {
    sendVerificationOTP: vi.fn(),
    sendPasswordResetOTP: vi.fn(),
  },
}));

const mockRepo = vi.mocked(authRepository);

const USER_ID = "00000000-0000-4000-8000-000000000001";
const SESSION_ID = "00000000-0000-4000-8000-000000000002";
const DAY = 24 * 60 * 60 * 1000;
const IS_PRODUCTION = env.NODE_ENV === "production";

// ─── Fixtures & helpers ──────────────────────────────────────────────────────

/** A valid refresh token issued a minute ago, so a rotation yields a different token. */
function issueRefreshToken(): string {
  const iat = Math.floor(Date.now() / 1000) - 60;
  return jwt.sign({ userId: USER_ID, typ: "refresh", iat }, env.JWT_REFRESH_SECRET, {
    expiresIn: "7d",
  });
}

function makeUser(overrides: Partial<User> = {}): User {
  const created = new Date(Date.now() - 30 * DAY);
  return {
    id: USER_ID,
    email: "user@example.com",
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

function makeSession(
  tokenHash: string,
  overrides: Partial<Session> = {},
): Session & { user: User } {
  return {
    id: SESSION_ID,
    userId: USER_ID,
    tokenHash,
    userAgent: null,
    ipAddress: null,
    expiresAt: new Date(Date.now() + 6 * DAY),
    revokedAt: null,
    createdAt: new Date(Date.now() - DAY),
    updatedAt: new Date(Date.now() - DAY),
    ...overrides,
    user: makeUser(),
  };
}

function refreshCookieHeaders(res: Response): string[] {
  return res.headers.getSetCookie().filter((c) => c.startsWith("refreshToken="));
}

function isClearingCookie(header: string): boolean {
  return header.startsWith("refreshToken=;") && header.includes("Expires=Thu, 01 Jan 1970");
}

function cookieExpires(header: string): Date {
  const match = /Expires=([^;]+)/.exec(header);
  if (!match) throw new Error(`No Expires attribute in: ${header}`);
  return new Date(match[1]);
}

function cookieMaxAge(header: string): number {
  const match = /Max-Age=(\d+)/.exec(header);
  if (!match) throw new Error(`No Max-Age attribute in: ${header}`);
  return Number(match[1]);
}

function cookieValue(header: string): string {
  return header.slice("refreshToken=".length, header.indexOf(";"));
}

let server: http.Server;
let baseUrl: string;

async function postAuth(path: "refresh" | "logout", refreshToken?: string) {
  return fetch(`${baseUrl}/api/auth/${path}`, {
    method: "POST",
    headers: refreshToken ? { Cookie: `refreshToken=${refreshToken}` } : {},
  });
}

beforeAll(async () => {
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => {
      const address = server.address();
      if (typeof address === "object" && address !== null) {
        baseUrl = `http://127.0.0.1:${address.port}`;
      }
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
});

// ─── POST /api/auth/refresh ──────────────────────────────────────────────────

describe("POST /api/auth/refresh — cookie handling", () => {
  it("sets a replacement refresh cookie with the existing security attributes", async () => {
    const oldToken = issueRefreshToken();
    mockRepo.findSessionByTokenHash.mockResolvedValue(makeSession(hashToken(oldToken)));
    mockRepo.rotateSession.mockResolvedValue(makeSession("rotated"));

    const res = await postAuth("refresh", oldToken);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(Object.keys(body.data)).toEqual(["accessToken"]);
    expect(verifyAccessToken(body.data.accessToken).userId).toBe(USER_ID);

    const cookies = refreshCookieHeaders(res);
    expect(cookies).toHaveLength(1);
    const [cookie] = cookies;
    const newToken = cookie.slice("refreshToken=".length, cookie.indexOf(";"));
    expect(newToken).not.toBe(oldToken);
    expect(verifyRefreshToken(newToken).userId).toBe(USER_ID);
    expect(mockRepo.rotateSession.mock.calls[0][1].tokenHash).toBe(hashToken(newToken));

    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/api/auth");
    expect(cookie.includes("Secure")).toBe(IS_PRODUCTION);

    // Cookie, rotated session and JWT all expire at the token's own exp.
    const { exp, iat } = jwt.decode(newToken) as jwt.JwtPayload;
    const expiresAt = new Date(exp! * 1000);
    expect(cookieExpires(cookie)).toEqual(expiresAt);
    expect(mockRepo.rotateSession.mock.calls[0][1].expiresAt).toEqual(expiresAt);
    expect(cookieMaxAge(cookie)).toBeGreaterThanOrEqual(exp! - iat! - 1);
    expect(cookieMaxAge(cookie)).toBeLessThanOrEqual(exp! - iat!);
  });

  it("rejects a request without a refresh cookie and sends no Set-Cookie", async () => {
    const res = await postAuth("refresh");
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.message).toBe("Refresh token is required");
    expect(refreshCookieHeaders(res)).toEqual([]);
    expect(mockRepo.findSessionByTokenHash).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "malformed / bad-signature token",
      message: "Invalid or expired refresh token",
      token: () => "not-a-jwt",
      setup: () => undefined,
    },
    {
      name: "unknown session",
      message: "Invalid refresh token",
      token: issueRefreshToken,
      setup: () => mockRepo.findSessionByTokenHash.mockResolvedValue(null),
    },
    {
      name: "expired session",
      message: "Session has expired. Please log in again.",
      token: issueRefreshToken,
      setup: (t: string) =>
        mockRepo.findSessionByTokenHash.mockResolvedValue(
          makeSession(hashToken(t), { expiresAt: new Date(Date.now() - 1000) }),
        ),
    },
  ])("clears the cookie for a definitively invalid token: $name", async ({ message, token, setup }) => {
    const t = token();
    setup(t);

    const res = await postAuth("refresh", t);
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.message).toBe(message);
    const cookies = refreshCookieHeaders(res);
    expect(cookies).toHaveLength(1);
    expect(isClearingCookie(cookies[0])).toBe(true);
    expect(cookies[0]).toContain("Path=/api/auth");
    expect(mockRepo.rotateSession).not.toHaveBeenCalled();
  });

  it("clears the cookie and revokes all sessions on reuse outside the grace window", async () => {
    const token = issueRefreshToken();
    mockRepo.findSessionByTokenHash.mockResolvedValue(
      makeSession(hashToken(token), { revokedAt: new Date(Date.now() - 60_000) }),
    );

    const res = await postAuth("refresh", token);

    expect(res.status).toBe(401);
    expect(mockRepo.revokeAllUserSessions).toHaveBeenCalledWith(USER_ID);
    const cookies = refreshCookieHeaders(res);
    expect(cookies).toHaveLength(1);
    expect(isClearingCookie(cookies[0])).toBe(true);
  });

  it("does not clear the cookie when the token was just rotated by another request (grace window)", async () => {
    const token = issueRefreshToken();
    mockRepo.findSessionByTokenHash.mockResolvedValue(
      makeSession(hashToken(token), { revokedAt: new Date(Date.now() - 2_000) }),
    );

    const res = await postAuth("refresh", token);
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.message).toContain("already refreshed from another request");
    expect(refreshCookieHeaders(res)).toEqual([]);
    expect(mockRepo.revokeAllUserSessions).not.toHaveBeenCalled();
  });

  it("does not clear the cookie when this request loses the rotation race", async () => {
    const token = issueRefreshToken();
    mockRepo.findSessionByTokenHash.mockResolvedValue(makeSession(hashToken(token)));
    mockRepo.rotateSession.mockResolvedValue(null);

    const res = await postAuth("refresh", token);
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.message).toContain("already refreshed concurrently");
    expect(refreshCookieHeaders(res)).toEqual([]);
  });

  it("lets the winner of two concurrent refreshes set the cookie while the loser sends none", async () => {
    const token = issueRefreshToken();
    mockRepo.findSessionByTokenHash.mockResolvedValue(makeSession(hashToken(token)));
    mockRepo.rotateSession
      .mockResolvedValueOnce(makeSession("rotated"))
      .mockResolvedValueOnce(null);

    const responses = await Promise.all([
      postAuth("refresh", token),
      postAuth("refresh", token),
    ]);

    const winner = responses.find((r) => r.status === 200);
    const loser = responses.find((r) => r.status === 401);
    expect(winner).toBeDefined();
    expect(loser).toBeDefined();

    const winnerCookies = refreshCookieHeaders(winner!);
    expect(winnerCookies).toHaveLength(1);
    expect(isClearingCookie(winnerCookies[0])).toBe(false);
    expect(refreshCookieHeaders(loser!)).toEqual([]);
  });

  it("does not clear the cookie on ServiceUnavailableError (503)", async () => {
    const token = issueRefreshToken();
    mockRepo.findSessionByTokenHash.mockRejectedValue(new ServiceUnavailableError());

    const res = await postAuth("refresh", token);

    expect(res.status).toBe(503);
    expect(refreshCookieHeaders(res)).toEqual([]);
  });

  it("does not clear the cookie on a transient database connection error (503)", async () => {
    const token = issueRefreshToken();
    mockRepo.rotateSession.mockRejectedValue(
      Object.assign(new Error("Can't reach database server"), { code: "P1001" }),
    );
    mockRepo.findSessionByTokenHash.mockResolvedValue(makeSession(hashToken(token)));

    const res = await postAuth("refresh", token);

    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBe("2");
    expect(refreshCookieHeaders(res)).toEqual([]);
  });

  it("does not clear the cookie on an unexpected internal error (500)", async () => {
    const token = issueRefreshToken();
    mockRepo.findSessionByTokenHash.mockRejectedValue(new Error("unexpected failure"));

    const res = await postAuth("refresh", token);

    expect(res.status).toBe(500);
    expect(refreshCookieHeaders(res)).toEqual([]);
  });
});

// ─── SEC-09: token purpose at the refresh endpoint ───────────────────────────

describe("POST /api/auth/refresh — token purpose (SEC-09)", () => {
  it("rejects an access-purpose token signed with the refresh secret, clears the cookie and never looks up a session", async () => {
    // What an access token would look like if both secrets were identical
    const disguised = jwt.sign({ userId: USER_ID, typ: "access" }, env.JWT_REFRESH_SECRET, {
      expiresIn: "15m",
    });

    const res = await postAuth("refresh", disguised);
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.message).toBe("Invalid or expired refresh token");
    const cookies = refreshCookieHeaders(res);
    expect(cookies).toHaveLength(1);
    expect(isClearingCookie(cookies[0])).toBe(true);
    expect(cookies[0]).toContain("Path=/api/auth");
    expect(mockRepo.findSessionByTokenHash).not.toHaveBeenCalled();
    expect(mockRepo.rotateSession).not.toHaveBeenCalled();
  });

  it("rejects a refresh token without typ, clears the cookie and never looks up a session", async () => {
    const iat = Math.floor(Date.now() / 1000) - 60;
    const untyped = jwt.sign({ userId: USER_ID, iat }, env.JWT_REFRESH_SECRET, {
      expiresIn: "7d",
    });
    expect((jwt.decode(untyped) as jwt.JwtPayload).typ).toBeUndefined();

    const res = await postAuth("refresh", untyped);
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.message).toBe("Invalid or expired refresh token");
    const cookies = refreshCookieHeaders(res);
    expect(cookies).toHaveLength(1);
    expect(isClearingCookie(cookies[0])).toBe(true);
    expect(mockRepo.findSessionByTokenHash).not.toHaveBeenCalled();
    expect(mockRepo.rotateSession).not.toHaveBeenCalled();
  });

  it("a typed refresh token rotates, and the new tokens carry their typ", async () => {
    const original = issueRefreshToken();
    expect((jwt.decode(original) as jwt.JwtPayload).typ).toBe("refresh");
    mockRepo.findSessionByTokenHash.mockResolvedValue(makeSession(hashToken(original)));
    mockRepo.rotateSession.mockResolvedValue(makeSession("rotated"));

    const res = await postAuth("refresh", original);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockRepo.findSessionByTokenHash).toHaveBeenCalledWith(hashToken(original));

    const [cookie] = refreshCookieHeaders(res);
    const rotated = cookieValue(cookie);
    expect((jwt.decode(rotated) as jwt.JwtPayload).typ).toBe("refresh");
    expect(verifyRefreshToken(rotated).userId).toBe(USER_ID);
    expect(mockRepo.rotateSession.mock.calls[0][1].tokenHash).toBe(hashToken(rotated));

    expect((jwt.decode(body.data.accessToken) as jwt.JwtPayload).typ).toBe("access");
    expect(verifyAccessToken(body.data.accessToken).userId).toBe(USER_ID);
  });
});

// ─── POST /api/auth/login ────────────────────────────────────────────────────

describe("POST /api/auth/login — refresh cookie lifetime", () => {
  it("sets a refresh cookie that expires exactly when the JWT and persisted session do", async () => {
    const password = "correct-password";
    mockRepo.findUserByEmail.mockResolvedValue(
      makeUser({ passwordHash: await hashPassword(password) }),
    );
    mockRepo.createSession.mockResolvedValue(makeSession("created"));

    const res = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "user@example.com", password }),
    });

    expect(res.status).toBe(200);
    const [cookie] = refreshCookieHeaders(res);
    const token = cookieValue(cookie);
    const { exp, iat } = jwt.decode(token) as jwt.JwtPayload;
    const expiresAt = new Date(exp! * 1000);

    expect(cookieExpires(cookie)).toEqual(expiresAt);
    expect(mockRepo.createSession.mock.calls[0][0].expiresAt).toEqual(expiresAt);
    expect(mockRepo.createSession.mock.calls[0][0].tokenHash).toBe(hashToken(token));
    expect(cookieMaxAge(cookie)).toBeGreaterThanOrEqual(exp! - iat! - 1);
    expect(cookieMaxAge(cookie)).toBeLessThanOrEqual(exp! - iat!);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/api/auth");
  });
});

// ─── POST /api/auth/verify (signs in) ────────────────────────────────────────

describe("POST /api/auth/verify — signs the new account in", () => {
  const REGISTRATION_TOKEN = "t".repeat(43);
  const REGISTRATION_ID = "00000000-0000-4000-8000-000000000003";

  function makePendingRegistration() {
    const now = Date.now();
    return {
      id: REGISTRATION_ID,
      email: "user@example.com",
      passwordHash: "$2b$10$placeholder",
      name: "Test User",
      tokenHash: hashToken(REGISTRATION_TOKEN),
      otpHash: hashOTP("123456", "email-verification"),
      codeExpiresAt: new Date(now + 5 * 60 * 1000),
      attempts: 0,
      maxAttempts: 5,
      sentAt: new Date(now - 60 * 1000),
      expiresAt: new Date(now + DAY),
      createdAt: new Date(now - 60 * 1000),
      updatedAt: new Date(now - 60 * 1000),
    };
  }

  async function postVerify(otp: string) {
    return fetch(`${baseUrl}/api/auth/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ registrationToken: REGISTRATION_TOKEN, otp }),
    });
  }

  it("returns the access token and user, and sets the refresh cookie like login", async () => {
    mockRepo.findPendingRegistrationByTokenHash.mockResolvedValue(makePendingRegistration());
    mockRepo.claimPendingRegistrationAttempt.mockResolvedValue({ status: "CLAIMED" });
    mockRepo.completePendingRegistration.mockResolvedValue({
      status: "COMPLETED",
      user: { id: USER_ID, email: "user@example.com", name: "Test User", tokenVersion: 0 },
    });
    mockRepo.createSession.mockResolvedValue(makeSession("created"));

    const res = await postVerify("123456");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(Object.keys(body.data).sort()).toEqual(["accessToken", "user"]);
    expect(body.data.user).toEqual({ id: USER_ID, email: "user@example.com", name: "Test User" });
    expect(verifyAccessToken(body.data.accessToken).userId).toBe(USER_ID);
    expect(mockRepo.findPendingRegistrationByTokenHash).toHaveBeenCalledWith(hashToken(REGISTRATION_TOKEN));

    const cookies = refreshCookieHeaders(res);
    expect(cookies).toHaveLength(1);
    const [cookie] = cookies;
    const token = cookieValue(cookie);
    expect(verifyRefreshToken(token).userId).toBe(USER_ID);
    expect(mockRepo.createSession.mock.calls[0][0].tokenHash).toBe(hashToken(token));
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/api/auth");
    expect(cookie.includes("Secure")).toBe(IS_PRODUCTION);
  });

  it("a wrong code is a 400 with no cookie and no session", async () => {
    mockRepo.findPendingRegistrationByTokenHash.mockResolvedValue(makePendingRegistration());
    mockRepo.claimPendingRegistrationAttempt.mockResolvedValue({ status: "CLAIMED" });

    const res = await postVerify("654321");
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe("Invalid verification code");
    expect(refreshCookieHeaders(res)).toHaveLength(0);
    expect(mockRepo.completePendingRegistration).not.toHaveBeenCalled();
    expect(mockRepo.createSession).not.toHaveBeenCalled();
  });

  it("an unknown or expired sign-up is a 404", async () => {
    mockRepo.findPendingRegistrationByTokenHash.mockResolvedValue(null);

    const res = await postVerify("123456");

    expect(res.status).toBe(404);
    expect(refreshCookieHeaders(res)).toHaveLength(0);
    expect(mockRepo.claimPendingRegistrationAttempt).not.toHaveBeenCalled();
  });
});

// ─── SEC-06: login failures must not reveal account existence ────────────────

describe("POST /api/auth/login — unknown email vs wrong password (SEC-06)", () => {
  async function postLogin(email: string, password: string) {
    return fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  }

  it("returns 401 with a byte-identical body for an unknown email and for a wrong password", async () => {
    mockRepo.findUserByEmail.mockResolvedValueOnce(null);
    const unknown = await postLogin("nobody@example.com", "some-wrong-password");

    mockRepo.findUserByEmail.mockResolvedValueOnce(
      makeUser({ passwordHash: await hashPassword("the-real-password") }),
    );
    const wrongPassword = await postLogin("user@example.com", "some-wrong-password");

    expect(unknown.status).toBe(401);
    expect(wrongPassword.status).toBe(401);

    const unknownBody = await unknown.text();
    const wrongPasswordBody = await wrongPassword.text();
    expect(unknownBody).toBe(wrongPasswordBody);
    expect(JSON.parse(unknownBody)).toEqual({
      success: false,
      error: { message: "Invalid email or password", statusCode: 401 },
    });

    // Neither response sets a refresh cookie or creates a session
    expect(refreshCookieHeaders(unknown)).toHaveLength(0);
    expect(refreshCookieHeaders(wrongPassword)).toHaveLength(0);
    expect(mockRepo.createSession).not.toHaveBeenCalled();
  });
});

// ─── POST /api/auth/logout ───────────────────────────────────────────────────

// ─── REL-01: HTTP contract when email delivery fails ─────────────────────────

describe("Email delivery failure does not change auth HTTP responses (REL-01)", () => {
  const mockEmail = vi.mocked(emailService);
  const smtpDown = () => Object.assign(new Error("connect ETIMEDOUT"), { code: "ETIMEDOUT" });

  let errorLog: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    errorLog = vi.spyOn(logger, "error").mockImplementation(() => undefined as never);
  });

  afterEach(() => {
    errorLog.mockRestore();
  });

  async function post(path: string, body: unknown) {
    return fetch(`${baseUrl}/api/auth/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("POST /register returns 201 with the registration token although the verification email fails", async () => {
    mockRepo.findUserByEmail.mockResolvedValue(null);
    mockRepo.createPendingRegistration.mockResolvedValue({
      status: "CREATED",
      registration: {
        id: "00000000-0000-4000-8000-000000000003",
        email: "user@example.com",
        name: null,
      },
    });
    mockEmail.sendVerificationOTP.mockRejectedValueOnce(smtpDown());

    const res = await post("register", { email: "user@example.com", password: "a-strong-password" });
    const body = await res.json();

    expect(res.status).toBe(201);
    expect(body.data).toEqual({
      registrationToken: expect.stringMatching(/^[A-Za-z0-9_-]{43}$/),
      email: "user@example.com",
      codeExpiresInSeconds: 600,
      resendAvailableInSeconds: 60,
    });
    // Only the token's hash is stored
    expect(mockRepo.createPendingRegistration.mock.calls[0][0].tokenHash).toBe(
      hashToken(body.data.registrationToken),
    );
  });

  it("POST /forgot-password returns an identical 200 body for a registered email (email failing) and an unknown one", async () => {
    mockRepo.findUserByEmail.mockResolvedValueOnce(makeUser());
    mockRepo.issuePasswordResetOtp.mockResolvedValueOnce({ status: "ISSUED" });
    mockEmail.sendPasswordResetOTP.mockRejectedValueOnce(smtpDown());
    const registered = await post("forgot-password", { email: "user@example.com" });

    mockRepo.findUserByEmail.mockResolvedValueOnce(null);
    const unknown = await post("forgot-password", { email: "nobody@example.com" });

    expect(registered.status).toBe(200);
    expect(unknown.status).toBe(200);
    expect(await registered.text()).toBe(await unknown.text());
    expect(mockEmail.sendPasswordResetOTP).toHaveBeenCalledTimes(1);
  });
});

describe("POST /api/auth/logout — cookie handling", () => {
  it("revokes the session and clears the cookie with the existing attributes", async () => {
    const token = issueRefreshToken();
    mockRepo.revokeSessionByTokenHash.mockResolvedValue({ count: 1 });

    const res = await postAuth("logout", token);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data.message).toBe("Logged out successfully");
    expect(mockRepo.revokeSessionByTokenHash).toHaveBeenCalledWith(hashToken(token));

    const cookies = refreshCookieHeaders(res);
    expect(cookies).toHaveLength(1);
    expect(isClearingCookie(cookies[0])).toBe(true);
    expect(cookies[0]).toContain("Path=/api/auth");
    expect(cookies[0]).toContain("HttpOnly");
    expect(cookies[0]).toContain("SameSite=Lax");
    expect(cookies[0].includes("Secure")).toBe(IS_PRODUCTION);
  });

  it("still clears the cookie when no refresh cookie is sent", async () => {
    const res = await postAuth("logout");

    expect(res.status).toBe(200);
    expect(mockRepo.revokeSessionByTokenHash).not.toHaveBeenCalled();
    const cookies = refreshCookieHeaders(res);
    expect(cookies).toHaveLength(1);
    expect(isClearingCookie(cookies[0])).toBe(true);
  });
});

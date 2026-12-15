import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import type http from "node:http";
import jwt from "jsonwebtoken";
import app from "../../app.js";
import { env } from "../../config/env.js";
import { authRepository } from "./auth.repository.js";
import {
  signRefreshToken,
  getTokenExpiresAt,
  hashToken,
  verifyRefreshToken,
} from "../../lib/jwt.js";
import { hashPassword } from "../../lib/password.js";
import type { Session, User } from "../../generated/prisma/client.js";

// Non-default refresh lifetime: if any 7-day value were still hardcoded, these tests fail.
vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return { ...actual, env: { ...actual.env, JWT_REFRESH_EXPIRES_IN: "90m" } };
});

// Real HTTP stack, controller, AuthService and JWT helpers; only persistence and email are mocked.
vi.mock("./auth.repository.js", () => ({
  authRepository: {
    findUserByEmail: vi.fn(),
    createSession: vi.fn(),
    findSessionByTokenHash: vi.fn(),
    rotateSession: vi.fn(),
    revokeAllUserSessions: vi.fn(),
    revokeSessionByTokenHash: vi.fn(),
  },
}));

vi.mock("../../service/email/email.service.js", () => ({
  emailService: {
    sendVerificationOTP: vi.fn(),
    sendPasswordResetOTP: vi.fn(),
  },
}));

const mockRepo = vi.mocked(authRepository);

const NOW = new Date("2026-11-06T12:00:00.000Z");
const LIFETIME_SECONDS = 90 * 60;
const EXPECTED_EXPIRY = new Date(NOW.getTime() + LIFETIME_SECONDS * 1000);
const DAY = 24 * 60 * 60 * 1000;
const USER_ID = "00000000-0000-4000-8000-000000000001";
const SESSION_ID = "00000000-0000-4000-8000-000000000002";
const EMAIL = "user@example.com";
const PASSWORD = "correct-password";

let passwordHash: string;
let server: http.Server;
let baseUrl: string;

function makeUser(): User {
  const created = new Date(NOW.getTime() - 30 * DAY);
  return {
    id: USER_ID,
    email: EMAIL,
    passwordHash,
    name: "Test User",
    isEmailVerified: true,
    tokenVersion: 0,
    verifiedAt: created,
    createdAt: created,
    updatedAt: created,
  };
}

function makeSession(tokenHash: string, overrides: Partial<Session> = {}): Session & { user: User } {
  return {
    id: SESSION_ID,
    userId: USER_ID,
    tokenHash,
    userAgent: null,
    ipAddress: null,
    expiresAt: EXPECTED_EXPIRY,
    revokedAt: null,
    createdAt: new Date(NOW.getTime() - DAY),
    updatedAt: new Date(NOW.getTime() - DAY),
    ...overrides,
    user: makeUser(),
  };
}

/** A refresh token issued a minute ago under the previous 7-day policy. */
function legacySevenDayToken(): string {
  const iat = Math.floor(NOW.getTime() / 1000) - 60;
  return jwt.sign({ userId: USER_ID, typ: "refresh", iat }, env.JWT_REFRESH_SECRET, {
    expiresIn: "7d",
  });
}

function refreshCookie(res: Response): string {
  const cookies = res.headers.getSetCookie().filter((c) => c.startsWith("refreshToken="));
  expect(cookies).toHaveLength(1);
  return cookies[0];
}

function cookieValue(header: string): string {
  return header.slice("refreshToken=".length, header.indexOf(";"));
}

function cookieExpires(header: string): Date {
  const match = /Expires=([^;]+)/.exec(header);
  if (!match) throw new Error(`No Expires attribute in: ${header}`);
  return new Date(match[1]);
}

async function login() {
  return fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
  });
}

async function postAuth(path: "refresh" | "logout", refreshToken?: string) {
  return fetch(`${baseUrl}/api/auth/${path}`, {
    method: "POST",
    headers: refreshToken ? { Cookie: `refreshToken=${refreshToken}` } : {},
  });
}

beforeAll(async () => {
  passwordHash = await hashPassword(PASSWORD);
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
  // Freeze only Date at a whole second so token, session and cookie expiry compare exactly.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  mockRepo.findUserByEmail.mockResolvedValue(makeUser());
  mockRepo.createSession.mockResolvedValue(makeSession("created"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Refresh lifetime follows JWT_REFRESH_EXPIRES_IN (non-default: 90m)", () => {
  it("applies the configured value (sanity check of the env override)", () => {
    expect(env.JWT_REFRESH_EXPIRES_IN).toBe("90m");
  });

  it("signs refresh JWTs with the configured 90-minute lifetime", () => {
    const token = signRefreshToken({ userId: USER_ID });
    const { exp, iat } = jwt.decode(token) as jwt.JwtPayload;

    expect(exp! - iat!).toBe(LIFETIME_SECONDS);
    expect(getTokenExpiresAt(token)).toEqual(EXPECTED_EXPIRY);
  });

  it("login: JWT exp, Session.expiresAt and cookie maxAge all match the configured lifetime", async () => {
    const res = await login();

    expect(res.status).toBe(200);
    const cookie = refreshCookie(res);
    const token = cookieValue(cookie);

    expect(getTokenExpiresAt(token)).toEqual(EXPECTED_EXPIRY);
    const [persisted] = mockRepo.createSession.mock.calls[0];
    expect(persisted.expiresAt).toEqual(EXPECTED_EXPIRY);
    expect(persisted.tokenHash).toBe(hashToken(token));
    expect(cookie).toContain(`Max-Age=${LIFETIME_SECONDS}`);
    expect(cookieExpires(cookie)).toEqual(EXPECTED_EXPIRY);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/api/auth");
  });

  it("rotation honors an already-issued 7-day session and gives the new session the configured lifetime", async () => {
    const oldToken = legacySevenDayToken();
    const legacyExpiry = new Date(NOW.getTime() + 6 * DAY);
    mockRepo.findSessionByTokenHash.mockResolvedValue(
      makeSession(hashToken(oldToken), { expiresAt: legacyExpiry }),
    );
    mockRepo.rotateSession.mockResolvedValue(makeSession("rotated"));

    const res = await postAuth("refresh", oldToken);

    // The legacy session is accepted on its stored expiry, not invalidated by the new config.
    expect(res.status).toBe(200);

    const [sessionId, newSession] = mockRepo.rotateSession.mock.calls[0];
    expect(sessionId).toBe(SESSION_ID);
    expect(newSession.expiresAt).toEqual(EXPECTED_EXPIRY);
    expect(newSession.expiresAt).not.toEqual(legacyExpiry);

    const cookie = refreshCookie(res);
    const newToken = cookieValue(cookie);
    expect(verifyRefreshToken(newToken).userId).toBe(USER_ID);
    expect(getTokenExpiresAt(newToken)).toEqual(EXPECTED_EXPIRY);
    expect(newSession.tokenHash).toBe(hashToken(newToken));
    expect(cookie).toContain(`Max-Age=${LIFETIME_SECONDS}`);
    expect(cookieExpires(cookie)).toEqual(EXPECTED_EXPIRY);
  });

  it("still rejects an expired session and clears its cookie", async () => {
    const token = legacySevenDayToken();
    mockRepo.findSessionByTokenHash.mockResolvedValue(
      makeSession(hashToken(token), { expiresAt: new Date(NOW.getTime() - 1000) }),
    );

    const res = await postAuth("refresh", token);
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.message).toBe("Session has expired. Please log in again.");
    expect(refreshCookie(res).startsWith("refreshToken=;")).toBe(true);
    expect(mockRepo.rotateSession).not.toHaveBeenCalled();
  });

  it("keeps AUTH-02 intact: a lost rotation race does not touch the cookie", async () => {
    const token = legacySevenDayToken();
    mockRepo.findSessionByTokenHash.mockResolvedValue(makeSession(hashToken(token)));
    mockRepo.rotateSession.mockResolvedValue(null);

    const res = await postAuth("refresh", token);

    expect(res.status).toBe(401);
    expect(res.headers.getSetCookie().filter((c) => c.startsWith("refreshToken="))).toEqual([]);
  });

  it("keeps AUTH-01 intact: two same-second logins get distinct tokens, both with the configured expiry", async () => {
    const [first, second] = [await login(), await login()];

    const a = cookieValue(refreshCookie(first));
    const b = cookieValue(refreshCookie(second));
    expect(a).not.toBe(b);
    expect((jwt.decode(a) as jwt.JwtPayload).jti).not.toBe((jwt.decode(b) as jwt.JwtPayload).jti);
    expect(getTokenExpiresAt(a)).toEqual(EXPECTED_EXPIRY);
    expect(getTokenExpiresAt(b)).toEqual(EXPECTED_EXPIRY);
    expect(mockRepo.createSession.mock.calls[0][0].tokenHash).not.toBe(
      mockRepo.createSession.mock.calls[1][0].tokenHash,
    );
  });

  it("logout still clears the refresh cookie", async () => {
    mockRepo.revokeSessionByTokenHash.mockResolvedValue({ count: 1 });

    const res = await postAuth("logout", legacySevenDayToken());

    expect(res.status).toBe(200);
    const cookie = refreshCookie(res);
    expect(cookie.startsWith("refreshToken=;")).toBe(true);
    expect(cookie).toContain("Expires=Thu, 01 Jan 1970");
    expect(cookie).toContain("Path=/api/auth");
  });
});

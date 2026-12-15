import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import bcrypt from "bcryptjs";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { comparePassword } from "../../lib/password.js";
import { authRepository } from "./auth.repository.js";
import { PASSWORD_TOO_LONG_MESSAGE } from "./auth.validator.js";
import type { Session, User } from "../../generated/prisma/client.js";

// SEC-05 over HTTP. Real routes, authenticate, request validation, controller, AuthService,
// bcrypt and error handler. Mocked: the Prisma user lookup used by authenticate (needed for
// PATCH /change-password), the auth repository, email delivery and socket disconnection.

vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("./auth.repository.js", () => ({
  authRepository: {
    findUserByEmail: vi.fn(),
    createSession: vi.fn(),
    createUserWithVerification: vi.fn(),
    findUserPasswordHashById: vi.fn(),
    updatePasswordAndRevokeSessions: vi.fn(),
    findUserWithLatestPasswordReset: vi.fn(),
    claimPasswordResetAttempt: vi.fn(),
    completePasswordReset: vi.fn(),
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
const EMAIL = "user@example.com";
const DAY = 24 * 60 * 60 * 1000;
/** 91 UTF-8 bytes: an account password set before the 72-byte limit existed. */
const LEGACY_LONG_PASSWORD = "k".repeat(72) + "-legacy-long-suffix";
const TOO_LONG = "n".repeat(73);

function makeUser(overrides: Partial<User> = {}): User {
  const created = new Date(Date.now() - 30 * DAY);
  return {
    id: USER_ID,
    email: EMAIL,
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

function makeSession(): Session {
  return {
    id: "00000000-0000-4000-8000-000000000002",
    userId: USER_ID,
    tokenHash: "created",
    userAgent: null,
    ipAddress: null,
    expiresAt: new Date(Date.now() + 6 * DAY),
    revokedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe("SEC-05 password byte limit over HTTP", () => {
  let server: http.Server;
  let baseUrl: string;
  let legacyHash: string;

  beforeAll(async () => {
    // Hashed the way accounts were before SEC-05 (no length check)
    legacyHash = await bcrypt.hash(LEGACY_LONG_PASSWORD, 10);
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
    mockFindUser.mockResolvedValue({
      id: USER_ID,
      email: EMAIL,
      name: "Test User",
      isEmailVerified: true,
      tokenVersion: 0,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    });
  });

  function send(method: string, path: string, body: unknown, token?: string) {
    return fetch(`${baseUrl}/api/auth/${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
  }

  async function expectPasswordTooLong(res: Response, field: string): Promise<void> {
    const body = await res.json();
    expect(res.status).toBe(400);
    expect(body.error.message).toBe("Validation failed");
    expect(body.error.details).toEqual([{ field, message: PASSWORD_TOO_LONG_MESSAGE }]);
  }

  // ─── New passwords over 72 bytes are rejected ─────────────────────────────

  it("POST /register rejects a password over 72 bytes before any database work", async () => {
    const res = await send("POST", "register", { email: EMAIL, password: TOO_LONG });

    await expectPasswordTooLong(res, "password");
    expect(mockRepo.findUserByEmail).not.toHaveBeenCalled();
    expect(mockRepo.createUserWithVerification).not.toHaveBeenCalled();
  });

  it("POST /reset-password rejects a new password over 72 bytes before the code is checked", async () => {
    const res = await send("POST", "reset-password", {
      email: EMAIL,
      otp: "123456",
      newPassword: TOO_LONG,
    });

    await expectPasswordTooLong(res, "newPassword");
    expect(mockRepo.findUserWithLatestPasswordReset).not.toHaveBeenCalled();
    expect(mockRepo.claimPasswordResetAttempt).not.toHaveBeenCalled();
  });

  it("PATCH /change-password rejects a new password over 72 bytes", async () => {
    const res = await send(
      "PATCH",
      "change-password",
      { currentPassword: LEGACY_LONG_PASSWORD, newPassword: TOO_LONG },
      signAccessToken({ userId: USER_ID }),
    );

    await expectPasswordTooLong(res, "newPassword");
    expect(mockRepo.findUserPasswordHashById).not.toHaveBeenCalled();
    expect(mockRepo.updatePasswordAndRevokeSessions).not.toHaveBeenCalled();
  });

  // ─── Verification of existing (possibly long) passwords is unchanged ──────

  it("POST /login does not reject a long password and signs in a legacy long-password account", async () => {
    mockRepo.findUserByEmail.mockResolvedValue(makeUser({ passwordHash: legacyHash }));
    mockRepo.createSession.mockResolvedValue(makeSession());

    const res = await send("POST", "login", { email: EMAIL, password: LEGACY_LONG_PASSWORD });
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.data.accessToken).toEqual(expect.any(String));
  });

  it("POST /login with a wrong long password is a normal 401, not a validation error", async () => {
    mockRepo.findUserByEmail.mockResolvedValue(makeUser({ passwordHash: legacyHash }));

    const res = await send("POST", "login", { email: EMAIL, password: "z".repeat(150) });
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error.message).toBe("Invalid email or password");
    expect(mockRepo.createSession).not.toHaveBeenCalled();
  });

  it("PATCH /change-password accepts a long current password and sets a new password of at most 72 bytes", async () => {
    mockRepo.findUserPasswordHashById.mockResolvedValue({ id: USER_ID, passwordHash: legacyHash });
    mockRepo.updatePasswordAndRevokeSessions.mockResolvedValue(undefined);
    const newPassword = "s".repeat(72);

    const res = await send(
      "PATCH",
      "change-password",
      { currentPassword: LEGACY_LONG_PASSWORD, newPassword },
      signAccessToken({ userId: USER_ID }),
    );

    expect(res.status).toBe(200);
    expect(mockRepo.updatePasswordAndRevokeSessions).toHaveBeenCalledTimes(1);
    const [userId, storedHash] = mockRepo.updatePasswordAndRevokeSessions.mock.calls[0]!;
    expect(userId).toBe(USER_ID);
    await expect(comparePassword(newPassword, storedHash)).resolves.toBe(true);
  });
});

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { signRefreshToken, getTokenExpiresAt, hashToken } from "../../lib/jwt.js";
import { runRetentionCleanup } from "../../lib/retention-cleanup.js";
import { authRepository } from "./auth.repository.js";
import { authService, RefreshSessionError } from "./auth.service.js";

// ---------------------------------------------------------------------------
// DATA-07 integration — real PostgreSQL via the app's Prisma client.
// Proves the retention cleanup deletes only rows with expiresAt < cutoff and
// leaves refresh-token reuse detection and code rotation/attempt/lock behaviour
// intact. Email delivery and socket disconnection are mocked.
//
// NOTE: the cleanup is global by design (it deletes every expired row in the
// target database, not only this suite's rows). Assertions are therefore made
// per row id, never on total counts. Run this file on its own.
// ---------------------------------------------------------------------------

vi.mock("../../service/email/email.service.js", () => ({
  emailService: {
    sendVerificationOTP: vi.fn(),
    sendPasswordResetOTP: vi.fn(),
  },
}));

vi.mock("./auth.socket-emitter.js", () => ({
  authSocketEmitter: { disconnectUserSockets: vi.fn() },
}));

const TEST_PREFIX = "integ-data07-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";
const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
const REUSE_MESSAGE =
  "Security alert: Refresh token reuse detected. All sessions have been terminated. Please log in again.";

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function deleteTestUsers(): Promise<void> {
  await prisma.pendingRegistration.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
  // Cascades sessions and password_resets
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

async function createUser() {
  return prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${randomUUID()}@test.local`,
      name: "Retention Integration User",
      passwordHash: PASSWORD_HASH,
      isEmailVerified: true,
    },
  });
}

async function createSession(userId: string, expiresAt: Date, revokedAt: Date | null) {
  return prisma.session.create({
    data: {
      userId,
      tokenHash: `${TEST_PREFIX}${randomUUID()}`,
      expiresAt,
      revokedAt,
    },
  });
}

async function remainingSessionIds(userId: string): Promise<Set<string>> {
  const rows = await prisma.session.findMany({ where: { userId }, select: { id: true } });
  return new Set(rows.map((r) => r.id));
}

type OtpRow = {
  userId: string;
  otpHash: string;
  expiresAt: Date;
  consumedAt?: Date | null;
  attempts?: number;
};

/** Seeds the four expiry/consumption states plus an `expiresAt == cutoff` boundary row. */
function otpFixtures(userId: string, cutoff: Date) {
  const past = new Date(cutoff.getTime() - HOUR_MS);
  const future = new Date(cutoff.getTime() + 10 * MINUTE_MS);
  return {
    expiredConsumed: {
      userId,
      otpHash: "data07-expired-consumed",
      expiresAt: past,
      consumedAt: new Date(past.getTime() - MINUTE_MS),
    },
    expiredUnconsumed: { userId, otpHash: "data07-expired-unconsumed", expiresAt: past },
    unexpiredConsumed: {
      userId,
      otpHash: "data07-unexpired-consumed",
      expiresAt: future,
      consumedAt: new Date(cutoff.getTime() - MINUTE_MS),
    },
    boundaryConsumed: {
      userId,
      otpHash: "data07-boundary-consumed",
      expiresAt: new Date(cutoff.getTime()),
      consumedAt: new Date(cutoff.getTime() - MINUTE_MS),
    },
  } satisfies Record<string, OtpRow>;
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestUsers();
}, 30_000);

afterAll(async () => {
  await deleteTestUsers();
}, 30_000);

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── Sessions ────────────────────────────────────────────────────────────────

describe("DATA-07 session retention cleanup (real PostgreSQL)", { timeout: 60_000 }, () => {
  it("deletes expired sessions (active or revoked) and preserves unexpired ones (active or revoked)", async () => {
    const user = await createUser();
    const cutoff = new Date();
    const past = new Date(cutoff.getTime() - HOUR_MS);
    const future = new Date(cutoff.getTime() + 7 * 24 * HOUR_MS);

    const expiredActive = await createSession(user.id, past, null);
    const expiredRevoked = await createSession(user.id, past, new Date(past.getTime() - HOUR_MS));
    const unexpiredActive = await createSession(user.id, future, null);
    const unexpiredRevoked = await createSession(user.id, future, new Date(cutoff.getTime() - HOUR_MS));
    // Strict `<`: a session expiring exactly at the cutoff is kept
    const boundary = await createSession(user.id, new Date(cutoff.getTime()), null);

    const deleted = await authRepository.deleteExpiredSessions(cutoff);
    // Global cleanup: at least this suite's two expired rows were removed
    expect(deleted).toBeGreaterThanOrEqual(2);

    const remaining = await remainingSessionIds(user.id);
    expect(remaining.has(expiredActive.id)).toBe(false);
    expect(remaining.has(expiredRevoked.id)).toBe(false);
    expect(remaining.has(unexpiredActive.id)).toBe(true);
    expect(remaining.has(unexpiredRevoked.id)).toBe(true);
    expect(remaining.has(boundary.id)).toBe(true);

    // Preserved rows are untouched
    const keptRevoked = await prisma.session.findUniqueOrThrow({ where: { id: unexpiredRevoked.id } });
    expect(keptRevoked.revokedAt?.getTime()).toBe(unexpiredRevoked.revokedAt?.getTime());
    const keptActive = await prisma.session.findUniqueOrThrow({ where: { id: unexpiredActive.id } });
    expect(keptActive.revokedAt).toBeNull();
  });

  it("is idempotent: a second run with the same cutoff deletes none of this suite's remaining rows", async () => {
    const user = await createUser();
    const cutoff = new Date();
    const kept = await createSession(user.id, new Date(cutoff.getTime() + HOUR_MS), null);
    await createSession(user.id, new Date(cutoff.getTime() - HOUR_MS), null);

    await authRepository.deleteExpiredSessions(cutoff);
    await authRepository.deleteExpiredSessions(cutoff);

    expect([...(await remainingSessionIds(user.id))]).toEqual([kept.id]);
  });

  it("keeps an unexpired revoked session, so refresh-token reuse detection still fires after cleanup", async () => {
    const user = await createUser();
    const token = signRefreshToken({ userId: user.id });
    const tokenExpiresAt = getTokenExpiresAt(token);
    expect(tokenExpiresAt.getTime()).toBeGreaterThan(Date.now());

    // The presented token was rotated away a minute ago (outside the 15s grace window)
    const rotatedAway = await prisma.session.create({
      data: {
        userId: user.id,
        tokenHash: hashToken(token),
        expiresAt: tokenExpiresAt,
        revokedAt: new Date(Date.now() - MINUTE_MS),
      },
    });
    const currentSession = await createSession(user.id, new Date(Date.now() + 7 * 24 * HOUR_MS), null);
    const expiredSession = await createSession(user.id, new Date(Date.now() - HOUR_MS), null);

    // The real orchestrator, as run by the scheduler
    const result = await runRetentionCleanup();
    expect(result).not.toBeNull();

    const afterCleanup = await remainingSessionIds(user.id);
    expect(afterCleanup.has(rotatedAway.id)).toBe(true);
    expect(afterCleanup.has(currentSession.id)).toBe(true);
    expect(afterCleanup.has(expiredSession.id)).toBe(false);

    const replay = authService.refreshSession(token);
    await expect(replay).rejects.toBeInstanceOf(RefreshSessionError);
    await expect(replay).rejects.toThrow(REUSE_MESSAGE);

    // Reuse response: every session revoked and the token version bumped
    const sessions = await prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(2);
    expect(sessions.every((s) => s.revokedAt !== null)).toBe(true);
    const reloaded = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(reloaded.tokenVersion).toBe(user.tokenVersion + 1);
  });
});

// ─── Pending sign-ups ────────────────────────────────────────────────────────

describe("DATA-07 pending sign-up retention cleanup (real PostgreSQL)", { timeout: 60_000 }, () => {
  /** A sign-up row for a fresh test email; `expiresAt` is the 24-hour sign-up window. */
  async function createPending(
    expiresAt: Date,
    overrides: { codeExpiresAt?: Date; attempts?: number; otpHash?: string } = {},
  ) {
    return prisma.pendingRegistration.create({
      data: {
        email: `${TEST_PREFIX}${randomUUID()}@test.local`,
        passwordHash: PASSWORD_HASH,
        tokenHash: `${TEST_PREFIX}${randomUUID()}`,
        otpHash: overrides.otpHash ?? "data07-pending",
        codeExpiresAt: overrides.codeExpiresAt ?? expiresAt,
        attempts: overrides.attempts ?? 0,
        // Sent before the resend cooldown, so a resend below may rotate the code
        sentAt: new Date(Date.now() - 2 * MINUTE_MS),
        expiresAt,
      },
    });
  }

  async function exists(id: string): Promise<boolean> {
    return (await prisma.pendingRegistration.findUnique({ where: { id } })) !== null;
  }

  it("deletes sign-ups whose 24-hour window ended and keeps live ones, even with an expired code", async () => {
    const cutoff = new Date();
    const expired = await createPending(new Date(cutoff.getTime() - HOUR_MS));
    // Strict `<`: a sign-up expiring exactly at the cutoff is kept
    const boundary = await createPending(new Date(cutoff.getTime()));
    // The code expired but the sign-up is still live: "resend code" must keep working
    const liveExpiredCode = await createPending(new Date(cutoff.getTime() + 20 * HOUR_MS), {
      codeExpiresAt: new Date(cutoff.getTime() - HOUR_MS),
    });
    const active = await createPending(new Date(cutoff.getTime() + 20 * HOUR_MS), {
      codeExpiresAt: new Date(cutoff.getTime() + 10 * MINUTE_MS),
      attempts: 2,
      otpHash: "data07-active",
    });

    const deleted = await authRepository.deleteExpiredPendingRegistrations(cutoff);
    expect(deleted).toBeGreaterThanOrEqual(1);

    expect(await exists(expired.id)).toBe(false);
    expect(await exists(boundary.id)).toBe(true);
    expect(await exists(liveExpiredCode.id)).toBe(true);
    expect(await exists(active.id)).toBe(true);

    const keptActive = await prisma.pendingRegistration.findUniqueOrThrow({ where: { id: active.id } });
    expect(keptActive.attempts).toBe(2);
    expect(keptActive.otpHash).toBe("data07-active");
  });

  it("the scheduled run reports pending sign-ups and leaves resend and attempt counting working", async () => {
    const cutoff = new Date();
    const expired = await createPending(new Date(cutoff.getTime() - HOUR_MS));
    const active = await createPending(new Date(cutoff.getTime() + 20 * HOUR_MS), {
      codeExpiresAt: new Date(cutoff.getTime() + 10 * MINUTE_MS),
      attempts: 2,
    });

    const result = await runRetentionCleanup(cutoff);
    expect(result?.pendingRegistrations).toBeGreaterThanOrEqual(1);
    expect(await exists(expired.id)).toBe(false);

    const rotated = await authRepository.rotatePendingRegistrationCode(active.tokenHash, "data07-rotated");
    expect(rotated).toMatchObject({ status: "ROTATED", registration: { id: active.id } });

    const after = await prisma.pendingRegistration.findUniqueOrThrow({ where: { id: active.id } });
    expect(after.otpHash).toBe("data07-rotated");
    expect(after.attempts).toBe(2); // rotating an active code preserves the attempt count

    await expect(authRepository.claimPendingRegistrationAttempt(active.id)).resolves.toEqual({
      status: "CLAIMED",
    });
    const claimed = await prisma.pendingRegistration.findUniqueOrThrow({ where: { id: active.id } });
    expect(claimed.attempts).toBe(3);
  });

  it("leaves the lock unchanged for an exhausted active code after cleanup", async () => {
    const cutoff = new Date();
    const exhausted = await createPending(new Date(cutoff.getTime() + 20 * HOUR_MS), {
      codeExpiresAt: new Date(cutoff.getTime() + 10 * MINUTE_MS),
      attempts: 5,
      otpHash: "data07-exhausted",
    });

    await runRetentionCleanup(cutoff);

    const refused = await authRepository.rotatePendingRegistrationCode(
      exhausted.tokenHash,
      "data07-should-not-apply",
    );
    expect(refused).toMatchObject({ status: "LOCKED" });

    const unchanged = await prisma.pendingRegistration.findUniqueOrThrow({ where: { id: exhausted.id } });
    expect(unchanged.otpHash).toBe("data07-exhausted");
    expect(unchanged.attempts).toBe(5);

    await expect(authRepository.claimPendingRegistrationAttempt(exhausted.id)).resolves.toEqual({
      status: "EXHAUSTED",
    });
  });
});

// ─── Password reset OTPs ─────────────────────────────────────────────────────

describe("DATA-07 password reset retention cleanup (real PostgreSQL)", { timeout: 60_000 }, () => {
  it("deletes expired codes (consumed or not) and preserves unexpired ones", async () => {
    const user = await createUser();
    const cutoff = new Date();
    const fx = otpFixtures(user.id, cutoff);

    const expiredConsumed = await prisma.passwordReset.create({ data: fx.expiredConsumed });
    const expiredUnconsumed = await prisma.passwordReset.create({ data: fx.expiredUnconsumed });
    const unexpiredConsumed = await prisma.passwordReset.create({ data: fx.unexpiredConsumed });
    const boundary = await prisma.passwordReset.create({ data: fx.boundaryConsumed });
    const active = await prisma.passwordReset.create({
      data: {
        userId: user.id,
        otpHash: "data07-active",
        expiresAt: new Date(cutoff.getTime() + 10 * MINUTE_MS),
        attempts: 2,
      },
    });

    const deleted = await authRepository.deleteExpiredPasswordResets(cutoff);
    expect(deleted).toBeGreaterThanOrEqual(2);

    const remaining = new Set(
      (await prisma.passwordReset.findMany({ where: { userId: user.id }, select: { id: true } })).map(
        (r) => r.id,
      ),
    );
    expect(remaining.has(expiredConsumed.id)).toBe(false);
    expect(remaining.has(expiredUnconsumed.id)).toBe(false);
    expect(remaining.has(unexpiredConsumed.id)).toBe(true);
    expect(remaining.has(boundary.id)).toBe(true);
    expect(remaining.has(active.id)).toBe(true);

    const keptActive = await prisma.passwordReset.findUniqueOrThrow({ where: { id: active.id } });
    expect(keptActive.attempts).toBe(2);
    expect(keptActive.consumedAt).toBeNull();
    expect(keptActive.otpHash).toBe("data07-active");
  });

  it("leaves rotation and attempt counting unchanged for an active code after cleanup", async () => {
    const user = await createUser();
    const cutoff = new Date();
    const fx = otpFixtures(user.id, cutoff);
    await prisma.passwordReset.create({ data: fx.expiredConsumed });
    await prisma.passwordReset.create({ data: fx.expiredUnconsumed });
    const active = await prisma.passwordReset.create({
      data: {
        userId: user.id,
        otpHash: "data07-active",
        expiresAt: new Date(cutoff.getTime() + 10 * MINUTE_MS),
        attempts: 2,
        // SEC-01: sent before the resend cooldown, so the reissue below may rotate it
        sentAt: new Date(cutoff.getTime() - 2 * MINUTE_MS),
      },
    });

    await runRetentionCleanup(cutoff);

    const issued = await authRepository.issuePasswordResetOtp(user.id, {
      otpHash: "data07-rotated",
      expiresAt: new Date(Date.now() + 10 * MINUTE_MS),
    });
    expect(issued).toEqual({ status: "ROTATED" });

    const rotated = await prisma.passwordReset.findUniqueOrThrow({ where: { id: active.id } });
    expect(rotated.otpHash).toBe("data07-rotated");
    expect(rotated.attempts).toBe(2);
    expect(rotated.consumedAt).toBeNull();
    expect(await prisma.passwordReset.count({ where: { userId: user.id } })).toBe(1);

    await expect(authRepository.claimPasswordResetAttempt(active.id)).resolves.toEqual({
      status: "CLAIMED",
    });
    const claimed = await prisma.passwordReset.findUniqueOrThrow({ where: { id: active.id } });
    expect(claimed.attempts).toBe(3);
  });

  it("leaves the lock unchanged for an exhausted active code after cleanup", async () => {
    const user = await createUser();
    const cutoff = new Date();
    const fx = otpFixtures(user.id, cutoff);
    await prisma.passwordReset.create({ data: fx.expiredUnconsumed });
    const exhausted = await prisma.passwordReset.create({
      data: {
        userId: user.id,
        otpHash: "data07-exhausted",
        expiresAt: new Date(cutoff.getTime() + 10 * MINUTE_MS),
        attempts: 5,
        maxAttempts: 5,
      },
    });

    await runRetentionCleanup(cutoff);

    const issued = await authRepository.issuePasswordResetOtp(user.id, {
      otpHash: "data07-should-not-apply",
      expiresAt: new Date(Date.now() + 10 * MINUTE_MS),
    });
    expect(issued).toEqual({ status: "LOCKED" });

    const unchanged = await prisma.passwordReset.findUniqueOrThrow({ where: { id: exhausted.id } });
    expect(unchanged.otpHash).toBe("data07-exhausted");
    expect(unchanged.attempts).toBe(5);
    expect(unchanged.consumedAt).toBeNull();
    expect(await prisma.passwordReset.count({ where: { userId: user.id } })).toBe(1);

    await expect(authRepository.claimPasswordResetAttempt(exhausted.id)).resolves.toEqual({
      status: "EXHAUSTED",
    });
  });
});

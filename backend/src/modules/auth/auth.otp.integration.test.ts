import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { AuthService } from "./auth.service.js";
import { OTP_RESEND_COOLDOWN_MS } from "./auth.repository.js";
import { emailService } from "../../service/email/email.service.js";
import { hashOTP } from "../../lib/otp.js";
import { comparePassword } from "../../lib/password.js";

// ---------------------------------------------------------------------------
// Integration tests — Real PostgreSQL via the app's Prisma client.
// Prove OTP attempt limits and issuance hold under real concurrency.
// Only email delivery is mocked (no real mail is sent).
// ---------------------------------------------------------------------------

vi.mock("../../service/email/email.service.js", () => ({
  emailService: {
    sendVerificationOTP: vi.fn(),
    sendPasswordResetOTP: vi.fn(),
  },
}));

const mockEmail = vi.mocked(emailService);

const TEST_PREFIX = "integ-auth-otp-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";
const NEW_PASSWORD = "integration-new-password";
const MAX_ATTEMPTS = 5;

const INVALID = "Invalid verification code";
const EXHAUSTED = "Too many failed attempts";
const CONSUMED = "already been used";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const service = new AuthService();

async function deleteTestUsers(): Promise<void> {
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

async function createUser(isEmailVerified: boolean) {
  return prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${randomUUID()}@test.local`,
      name: "OTP Integration User",
      passwordHash: PASSWORD_HASH,
      isEmailVerified,
    },
  });
}

function lastSentOtp(mockFn: typeof mockEmail.sendVerificationOTP): string {
  const call = mockFn.mock.calls.at(-1);
  if (!call) throw new Error("Expected an OTP email to have been sent");
  return call[2];
}

function wrongCodeFor(otp: string): string {
  return otp === "100000" ? "100001" : "100000";
}

const GENERIC = "Invalid or expired verification code";
const ALREADY_VERIFIED = "Email is already verified";

/**
 * Settles concurrent requests and buckets every outcome.
 * A submission that starts after the code was consumed legitimately sees either
 * "already verified" (email) or the generic message (reset: no active code left).
 */
async function settle(requests: Promise<{ message: string }>[]) {
  const results = await Promise.allSettled(requests);
  const messages = results.map((r) =>
    r.status === "fulfilled" ? r.value.message : (r.reason as Error).message,
  );
  const outcome = {
    messages,
    successes: messages.filter((m) => m.includes("successfully")).length,
    alreadyVerified: messages.filter((m) => m.includes(ALREADY_VERIFIED)).length,
    invalid: messages.filter((m) => m === INVALID).length,
    exhausted: messages.filter((m) => m.includes(EXHAUSTED)).length,
    consumed: messages.filter((m) => m.includes(CONSUMED)).length,
    generic: messages.filter((m) => m === GENERIC).length,
  };
  // Every outcome must be one of the expected kinds (no 500s or unknown errors).
  const accounted =
    outcome.successes +
    outcome.alreadyVerified +
    outcome.invalid +
    outcome.exhausted +
    outcome.consumed +
    outcome.generic;
  expect(accounted, `unexpected outcomes: ${JSON.stringify(messages)}`).toBe(messages.length);
  return outcome;
}

async function unconsumedVerifications(userId: string) {
  return prisma.emailVerification.findMany({
    where: { userId, consumedAt: null },
  });
}

async function unconsumedResets(userId: string) {
  return prisma.passwordReset.findMany({ where: { userId, consumedAt: null } });
}

/** SEC-01: backdates a code's sentAt past the resend cooldown, so a reissue may rotate it. */
async function stepPastResendCooldown(kind: "verification" | "reset", id: string): Promise<void> {
  const sentAt = new Date(Date.now() - OTP_RESEND_COOLDOWN_MS - 1000);
  if (kind === "verification") {
    await prisma.emailVerification.update({ where: { id }, data: { sentAt } });
  } else {
    await prisma.passwordReset.update({ where: { id }, data: { sentAt } });
  }
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestUsers();
}, 30_000);

afterAll(async () => {
  // Cascades email_verifications, password_resets and sessions
  await deleteTestUsers();
}, 30_000);

beforeEach(() => {
  vi.clearAllMocks();
});

// ─── Email verification ──────────────────────────────────────────────────────

describe("OTP brute-force protection — email verification (real PostgreSQL)", { timeout: 30_000 }, () => {
  it("never lets concurrent incorrect submissions exceed the attempt limit", async () => {
    const user = await createUser(false);
    await service.resendVerification({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendVerificationOTP);
    const wrong = wrongCodeFor(otp);

    const outcome = await settle(
      Array.from({ length: 12 }, () => service.verifyEmail({ email: user.email, otp: wrong })),
    );

    expect(outcome.invalid).toBe(MAX_ATTEMPTS);
    expect(outcome.exhausted).toBe(12 - MAX_ATTEMPTS);
    const [record] = await unconsumedVerifications(user.id);
    expect(record.attempts).toBe(MAX_ATTEMPTS);

    // The correct code is unusable once exhausted
    await expect(service.verifyEmail({ email: user.email, otp })).rejects.toThrow(EXHAUSTED);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.isEmailVerified).toBe(false);
  });

  it("accepts the correct code on the last allowed attempt and then consumes it", async () => {
    const user = await createUser(false);
    await service.resendVerification({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendVerificationOTP);

    for (let i = 0; i < MAX_ATTEMPTS - 1; i++) {
      await expect(
        service.verifyEmail({ email: user.email, otp: wrongCodeFor(otp) }),
      ).rejects.toThrow(INVALID);
    }

    await expect(service.verifyEmail({ email: user.email, otp })).resolves.toEqual({
      message: "Email verified successfully. You can now log in.",
    });

    const record = await prisma.emailVerification.findFirstOrThrow({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
    });
    expect(record.attempts).toBe(MAX_ATTEMPTS);
    expect(record.consumedAt).not.toBeNull();
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.isEmailVerified).toBe(true);
  });

  it("lets a correct code succeed when submitted concurrently with incorrect ones and attempts remain", async () => {
    const user = await createUser(false);
    await service.resendVerification({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendVerificationOTP);
    const wrong = wrongCodeFor(otp);

    // 4 submissions fit within the 5-attempt budget, so every one must be evaluated.
    const outcome = await settle([
      service.verifyEmail({ email: user.email, otp: wrong }),
      service.verifyEmail({ email: user.email, otp }),
      service.verifyEmail({ email: user.email, otp: wrong }),
      service.verifyEmail({ email: user.email, otp: wrong }),
    ]);

    expect(outcome.successes).toBe(1);
    // A wrong guess either claimed an attempt (invalid) or arrived after the code was consumed.
    expect(outcome.invalid + outcome.consumed + outcome.alreadyVerified).toBe(3);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.isEmailVerified).toBe(true);
    const record = await prisma.emailVerification.findFirstOrThrow({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
    });
    expect(record.attempts).toBeLessThanOrEqual(4);
    expect(record.consumedAt).not.toBeNull();
  });

  it("keeps the total within the limit when correct and incorrect submissions race for the last attempts", async () => {
    const user = await createUser(false);
    await service.resendVerification({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendVerificationOTP);
    const wrong = wrongCodeFor(otp);

    for (let i = 0; i < 3; i++) {
      await expect(service.verifyEmail({ email: user.email, otp: wrong })).rejects.toThrow(INVALID);
    }

    // Only 2 attempts remain for 6 concurrent submissions.
    const outcome = await settle([
      service.verifyEmail({ email: user.email, otp }),
      ...Array.from({ length: 5 }, () => service.verifyEmail({ email: user.email, otp: wrong })),
    ]);

    // At most the 2 remaining attempts were evaluated against the code.
    expect(outcome.successes).toBeLessThanOrEqual(1);
    expect(outcome.successes + outcome.invalid).toBeLessThanOrEqual(2);

    const record = await prisma.emailVerification.findFirstOrThrow({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
    });
    expect(record.attempts).toBeLessThanOrEqual(MAX_ATTEMPTS);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.isEmailVerified).toBe(outcome.successes === 1);
  });

  it("rotates the code on reissue without resetting the attempts already used", async () => {
    const user = await createUser(false);
    await service.resendVerification({ email: user.email });
    const firstOtp = lastSentOtp(mockEmail.sendVerificationOTP);
    const [original] = await unconsumedVerifications(user.id);

    for (let i = 0; i < 3; i++) {
      await expect(
        service.verifyEmail({ email: user.email, otp: wrongCodeFor(firstOtp) }),
      ).rejects.toThrow(INVALID);
    }

    await stepPastResendCooldown("verification", original.id);
    await service.resendVerification({ email: user.email });
    const secondOtp = lastSentOtp(mockEmail.sendVerificationOTP);
    expect(mockEmail.sendVerificationOTP).toHaveBeenCalledTimes(2);

    const active = await unconsumedVerifications(user.id);
    expect(active).toHaveLength(1);
    expect(active[0].id).toBe(original.id);
    expect(active[0].attempts).toBe(3);
    expect(active[0].otpHash).toBe(hashOTP(secondOtp, "email-verification"));

    // The replaced code no longer works (4th attempt); the new one does (5th attempt).
    if (firstOtp !== secondOtp) {
      await expect(service.verifyEmail({ email: user.email, otp: firstOtp })).rejects.toThrow(INVALID);
    }
    await expect(service.verifyEmail({ email: user.email, otp: secondOtp })).resolves.toBeDefined();
  });

  it("issues no new code while the active code is exhausted", async () => {
    const user = await createUser(false);
    await service.resendVerification({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendVerificationOTP);

    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await expect(
        service.verifyEmail({ email: user.email, otp: wrongCodeFor(otp) }),
      ).rejects.toThrow(INVALID);
    }

    mockEmail.sendVerificationOTP.mockClear();
    const response = await service.resendVerification({ email: user.email });

    expect(response.message).toContain("If an unverified account exists");
    expect(mockEmail.sendVerificationOTP).not.toHaveBeenCalled();
    const records = await prisma.emailVerification.findMany({ where: { userId: user.id } });
    expect(records).toHaveLength(1);
    expect(records[0].attempts).toBe(MAX_ATTEMPTS);
    expect(records[0].otpHash).toBe(hashOTP(otp, "email-verification"));
    await expect(service.verifyEmail({ email: user.email, otp })).rejects.toThrow(EXHAUSTED);
  });

  it("grants a fresh budget only after the exhausted code expires", async () => {
    const user = await createUser(false);
    await service.resendVerification({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendVerificationOTP);
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      await expect(
        service.verifyEmail({ email: user.email, otp: wrongCodeFor(otp) }),
      ).rejects.toThrow(INVALID);
    }
    const [exhausted] = await unconsumedVerifications(user.id);
    await prisma.emailVerification.update({
      where: { id: exhausted.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await service.resendVerification({ email: user.email });
    const freshOtp = lastSentOtp(mockEmail.sendVerificationOTP);

    const active = await unconsumedVerifications(user.id);
    expect(active).toHaveLength(1);
    expect(active[0].id).not.toBe(exhausted.id);
    expect(active[0].attempts).toBe(0);
    const old = await prisma.emailVerification.findUniqueOrThrow({ where: { id: exhausted.id } });
    expect(old.consumedAt).not.toBeNull();

    await expect(service.verifyEmail({ email: user.email, otp: freshOtp })).resolves.toBeDefined();
  });

  it("produces a single active code when reissue requests race", async () => {
    const user = await createUser(false);

    await Promise.all(
      Array.from({ length: 6 }, () => service.resendVerification({ email: user.email })),
    );

    const active = await unconsumedVerifications(user.id);
    expect(active).toHaveLength(1);
    expect(active[0].attempts).toBe(0);
    const sentHashes = mockEmail.sendVerificationOTP.mock.calls.map((c) =>
      hashOTP(c[2], "email-verification"),
    );
    expect(sentHashes).toContain(active[0].otpHash);
  });

  it("neither rotates nor emails a code reissued within the resend cooldown (SEC-01)", async () => {
    const user = await createUser(false);
    const first = await service.resendVerification({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendVerificationOTP);
    const [before] = await unconsumedVerifications(user.id);

    const second = await service.resendVerification({ email: user.email });

    expect(second).toEqual(first);
    expect(mockEmail.sendVerificationOTP).toHaveBeenCalledTimes(1);
    const after = await unconsumedVerifications(user.id);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before.id);
    expect(after[0].otpHash).toBe(before.otpHash);
    expect(after[0].sentAt).toEqual(before.sentAt);
    expect(after[0].expiresAt).toEqual(before.expiresAt);

    // The code already sent keeps working
    await expect(service.verifyEmail({ email: user.email, otp })).resolves.toBeDefined();
  });

  it("rejects an expired code without counting an attempt", async () => {
    const user = await createUser(false);
    await service.resendVerification({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendVerificationOTP);
    const [record] = await unconsumedVerifications(user.id);
    await prisma.emailVerification.update({
      where: { id: record.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await expect(service.verifyEmail({ email: user.email, otp })).rejects.toThrow("expired");

    const after = await prisma.emailVerification.findUniqueOrThrow({ where: { id: record.id } });
    expect(after.attempts).toBe(0);
    expect(after.consumedAt).toBeNull();
  });
});

// ─── Password reset ──────────────────────────────────────────────────────────

describe("OTP brute-force protection — password reset (real PostgreSQL)", { timeout: 30_000 }, () => {
  it("never lets concurrent incorrect submissions exceed the attempt limit", async () => {
    const user = await createUser(true);
    await service.forgotPassword({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendPasswordResetOTP);
    const wrong = wrongCodeFor(otp);

    const outcome = await settle(
      Array.from({ length: 12 }, () =>
        service.resetPassword({ email: user.email, otp: wrong, newPassword: NEW_PASSWORD }),
      ),
    );

    expect(outcome.invalid).toBe(MAX_ATTEMPTS);
    expect(outcome.exhausted).toBe(12 - MAX_ATTEMPTS);
    const [record] = await unconsumedResets(user.id);
    expect(record.attempts).toBe(MAX_ATTEMPTS);

    await expect(
      service.resetPassword({ email: user.email, otp, newPassword: NEW_PASSWORD }),
    ).rejects.toThrow(EXHAUSTED);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.passwordHash).toBe(PASSWORD_HASH);
  });

  it("accepts the correct code on the last allowed attempt, revokes sessions, and cannot be reused", async () => {
    const user = await createUser(true);
    const future = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
    await prisma.session.createMany({
      data: [
        { userId: user.id, tokenHash: `${TEST_PREFIX}${randomUUID()}`, expiresAt: future },
        { userId: user.id, tokenHash: `${TEST_PREFIX}${randomUUID()}`, expiresAt: future },
      ],
    });

    await service.forgotPassword({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendPasswordResetOTP);

    for (let i = 0; i < MAX_ATTEMPTS - 1; i++) {
      await expect(
        service.resetPassword({ email: user.email, otp: wrongCodeFor(otp), newPassword: NEW_PASSWORD }),
      ).rejects.toThrow(INVALID);
    }

    await expect(
      service.resetPassword({ email: user.email, otp, newPassword: NEW_PASSWORD }),
    ).resolves.toEqual({ message: "Password reset successfully. Please log in again." });

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(await comparePassword(NEW_PASSWORD, after.passwordHash)).toBe(true);

    const sessions = await prisma.session.findMany({ where: { userId: user.id } });
    expect(sessions).toHaveLength(2);
    expect(sessions.every((s) => s.revokedAt !== null)).toBe(true);

    // Consumed code: no active reset record remains, so reuse gets the generic message
    await expect(
      service.resetPassword({ email: user.email, otp, newPassword: "another-password" }),
    ).rejects.toThrow("Invalid or expired verification code");
  });

  it("lets a correct code succeed when submitted concurrently with incorrect ones and attempts remain", async () => {
    const user = await createUser(true);
    await service.forgotPassword({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendPasswordResetOTP);
    const wrong = wrongCodeFor(otp);

    const outcome = await settle([
      service.resetPassword({ email: user.email, otp: wrong, newPassword: NEW_PASSWORD }),
      service.resetPassword({ email: user.email, otp, newPassword: NEW_PASSWORD }),
      service.resetPassword({ email: user.email, otp: wrong, newPassword: NEW_PASSWORD }),
      service.resetPassword({ email: user.email, otp: wrong, newPassword: NEW_PASSWORD }),
    ]);

    expect(outcome.successes).toBe(1);
    expect(outcome.invalid + outcome.consumed + outcome.generic).toBe(3);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(await comparePassword(NEW_PASSWORD, after.passwordHash)).toBe(true);
  });

  it("rotates the code on reissue without resetting attempts, and refuses reissue once exhausted", async () => {
    const user = await createUser(true);
    await service.forgotPassword({ email: user.email });
    const firstOtp = lastSentOtp(mockEmail.sendPasswordResetOTP);
    const [original] = await unconsumedResets(user.id);

    for (let i = 0; i < 3; i++) {
      await expect(
        service.resetPassword({ email: user.email, otp: wrongCodeFor(firstOtp), newPassword: NEW_PASSWORD }),
      ).rejects.toThrow(INVALID);
    }

    await stepPastResendCooldown("reset", original.id);
    await service.forgotPassword({ email: user.email });
    const secondOtp = lastSentOtp(mockEmail.sendPasswordResetOTP);
    const rotated = await unconsumedResets(user.id);
    expect(rotated).toHaveLength(1);
    expect(rotated[0].id).toBe(original.id);
    expect(rotated[0].attempts).toBe(3);
    expect(rotated[0].otpHash).toBe(hashOTP(secondOtp, "password-reset"));

    for (let i = 0; i < 2; i++) {
      await expect(
        service.resetPassword({ email: user.email, otp: wrongCodeFor(secondOtp), newPassword: NEW_PASSWORD }),
      ).rejects.toThrow(INVALID);
    }

    mockEmail.sendPasswordResetOTP.mockClear();
    await service.forgotPassword({ email: user.email });
    expect(mockEmail.sendPasswordResetOTP).not.toHaveBeenCalled();
    const locked = await unconsumedResets(user.id);
    expect(locked).toHaveLength(1);
    expect(locked[0].attempts).toBe(MAX_ATTEMPTS);
    await expect(
      service.resetPassword({ email: user.email, otp: secondOtp, newPassword: NEW_PASSWORD }),
    ).rejects.toThrow(EXHAUSTED);
  });

  it("produces a single active code when reissue requests race", async () => {
    const user = await createUser(true);

    await Promise.all(
      Array.from({ length: 6 }, () => service.forgotPassword({ email: user.email })),
    );

    const active = await unconsumedResets(user.id);
    expect(active).toHaveLength(1);
    expect(active[0].attempts).toBe(0);
    const sentHashes = mockEmail.sendPasswordResetOTP.mock.calls.map((c) =>
      hashOTP(c[2], "password-reset"),
    );
    expect(sentHashes).toContain(active[0].otpHash);
  });

  it("neither rotates nor emails a code reissued within the resend cooldown (SEC-01)", async () => {
    const user = await createUser(true);
    const first = await service.forgotPassword({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendPasswordResetOTP);
    const [before] = await unconsumedResets(user.id);

    const second = await service.forgotPassword({ email: user.email });

    expect(second).toEqual(first);
    expect(mockEmail.sendPasswordResetOTP).toHaveBeenCalledTimes(1);
    const after = await unconsumedResets(user.id);
    expect(after).toHaveLength(1);
    expect(after[0].id).toBe(before.id);
    expect(after[0].otpHash).toBe(before.otpHash);
    expect(after[0].sentAt).toEqual(before.sentAt);
    expect(after[0].expiresAt).toEqual(before.expiresAt);

    // The code already sent keeps working
    await expect(
      service.resetPassword({ email: user.email, otp, newPassword: NEW_PASSWORD }),
    ).resolves.toBeDefined();
  });

  it("rejects an expired code without counting an attempt", async () => {
    const user = await createUser(true);
    await service.forgotPassword({ email: user.email });
    const otp = lastSentOtp(mockEmail.sendPasswordResetOTP);
    const [record] = await unconsumedResets(user.id);
    await prisma.passwordReset.update({
      where: { id: record.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });

    await expect(
      service.resetPassword({ email: user.email, otp, newPassword: NEW_PASSWORD }),
    ).rejects.toThrow("expired");

    const after = await prisma.passwordReset.findUniqueOrThrow({ where: { id: record.id } });
    expect(after.attempts).toBe(0);
    const userAfter = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(userAfter.passwordHash).toBe(PASSWORD_HASH);
  });
});

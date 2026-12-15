import { prisma } from "../../lib/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import { ConflictError } from "../../errors/app.error.js";

export type OtpUnavailableReason = "NOT_FOUND" | "CONSUMED" | "EXHAUSTED" | "EXPIRED";

/**
 * Outcome of atomically reserving one OTP attempt.
 * CLAIMED means this submission holds one of the record's remaining attempts.
 */
export type OtpAttemptClaimResult =
  | { status: "CLAIMED" }
  | { status: OtpUnavailableReason };

/**
 * Outcome of issuing an OTP.
 * - ISSUED: a fresh record with a full attempt budget was created.
 * - ROTATED: the active record received a new code; its attempt count was preserved.
 * - LOCKED: the active record has exhausted its attempts; no new code until it expires.
 * - COOLDOWN: the active code was emailed less than OTP_RESEND_COOLDOWN_MS ago; nothing
 *   changes and nothing should be sent (SEC-01: stops inbox flooding).
 */
export type OtpIssueResult = { status: "ISSUED" | "ROTATED" | "LOCKED" | "COOLDOWN" };

/** SEC-01: minimum time between two code emails for the same active code. */
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;

/**
 * Decides what happens to an active (unconsumed, unexpired) code on reissue, before any
 * write: LOCKED when its attempts are used up, COOLDOWN when it was sent too recently,
 * otherwise null (rotate it). Callers hold the per-user row lock, so issuance cannot race
 * itself; attempt claims do not take that lock, so the rotation stays conditional too.
 */
function classifyActiveOtpForReissue(
  active: { attempts: number; maxAttempts: number; sentAt: Date },
  now: Date,
): "LOCKED" | "COOLDOWN" | null {
  if (active.attempts >= active.maxAttempts) return "LOCKED";
  if (now.getTime() - active.sentAt.getTime() < OTP_RESEND_COOLDOWN_MS) return "COOLDOWN";
  return null;
}

const ACTIVE_OTP_REISSUE_SELECT = {
  id: true,
  attempts: true,
  maxAttempts: true,
  sentAt: true,
} as const;

function classifyUnavailableOtp(
  record: {
    consumedAt: Date | null;
    attempts: number;
    maxAttempts: number;
    expiresAt: Date;
  } | null,
  now: Date,
): OtpUnavailableReason {
  if (!record) return "NOT_FOUND";
  if (record.consumedAt !== null) return "CONSUMED";
  if (record.attempts >= record.maxAttempts) return "EXHAUSTED";
  if (record.expiresAt <= now) return "EXPIRED";
  // The conditional update matched nothing, yet the row now looks claimable: its state
  // changed underneath us. Refuse (generic) rather than grant an unaccounted attempt.
  return "NOT_FOUND";
}

const OTP_STATE_SELECT = {
  consumedAt: true,
  attempts: true,
  maxAttempts: true,
  expiresAt: true,
} as const;

export class AuthRepository {
  /**
   * Finds a user by their unique email address.
   */
  async findUserByEmail(email: string) {
    return prisma.user.findUnique({
      where: { email },
    });
  }

  /**
   * Atomically creates a new unverified user and their first verification OTP.
   * Concurrency Safe: Catches P2002 unique constraint violations and translates to ConflictError.
   */
  async createUserWithVerification(data: {
    email: string;
    passwordHash: string;
    name?: string;
    otpHash: string;
    expiresAt: Date;
  }) {
    try {
      return await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            email: data.email,
            passwordHash: data.passwordHash,
            name: data.name,
            isEmailVerified: false,
          },
        });

        const verification = await tx.emailVerification.create({
          data: {
            userId: user.id,
            otpHash: data.otpHash,
            expiresAt: data.expiresAt,
          },
        });

        return { user, verification };
      });
    } catch (error) {
      // Concurrency guard: Catch database-level unique constraint race
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        throw new ConflictError("An account with this email already exists");
      }
      throw error;
    }
  }

  /**
   * Issues a verification OTP for an existing unverified user without resetting
   * an active attempt budget.
   *
   * Serialized per user (row lock on users) so concurrent requests cannot each
   * create a fresh record with a full budget.
   * - Active (unconsumed, unexpired) code with attempts exhausted: no new code until it
   *   expires (LOCKED).
   * - Active code emailed less than OTP_RESEND_COOLDOWN_MS ago: unchanged (COOLDOWN).
   * - Active code otherwise: rotate its code, expiry and sentAt in place, preserving the
   *   attempt count (ROTATED).
   * - No active code: invalidate stale codes and create a fresh record (ISSUED).
   */
  async issueVerificationOtp(
    userId: string,
    data: {
      otpHash: string;
      expiresAt: Date;
    },
  ): Promise<OtpIssueResult> {
    return prisma.$transaction(async (tx) => {
      const now = new Date();

      await tx.$queryRaw`SELECT id FROM "users" WHERE id = ${userId} FOR UPDATE`;

      const active = await tx.emailVerification.findFirst({
        where: { userId, consumedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: "desc" },
        select: ACTIVE_OTP_REISSUE_SELECT,
      });

      if (active) {
        const refused = classifyActiveOtpForReissue(active, now);
        if (refused) return { status: refused };

        const rotated = await tx.emailVerification.updateMany({
          where: {
            id: active.id,
            consumedAt: null,
            attempts: { lt: tx.emailVerification.fields.maxAttempts },
          },
          data: { otpHash: data.otpHash, expiresAt: data.expiresAt, sentAt: now },
        });
        return { status: rotated.count === 1 ? "ROTATED" : "LOCKED" };
      }

      await tx.emailVerification.updateMany({
        where: { userId, consumedAt: null },
        data: { consumedAt: now },
      });

      await tx.emailVerification.create({
        data: {
          userId,
          otpHash: data.otpHash,
          expiresAt: data.expiresAt,
          // Same (application) clock as the cooldown comparison and expiresAt
          sentAt: now,
        },
      });

      return { status: "ISSUED" };
    }, { maxWait: 10000, timeout: 15000 });
  }

  /**
   * Finds a user along with their latest unconsumed verification record.
   */
  async findUserWithLatestVerification(email: string) {
    return prisma.user.findUnique({
      where: { email },
      include: {
        verifications: {
          where: { consumedAt: null },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });
  }

  /**
   * Atomically reserves one attempt on a verification OTP before the code is checked.
   * A single conditional UPDATE (attempts < maxAttempts, unconsumed, unexpired) so
   * concurrent submissions can never exceed maxAttempts in total.
   */
  async claimVerificationAttempt(
    verificationId: string,
  ): Promise<OtpAttemptClaimResult> {
    const now = new Date();

    const claimed = await prisma.emailVerification.updateMany({
      where: {
        id: verificationId,
        consumedAt: null,
        expiresAt: { gt: now },
        attempts: { lt: prisma.emailVerification.fields.maxAttempts },
      },
      data: { attempts: { increment: 1 } },
    });

    if (claimed.count === 1) {
      return { status: "CLAIMED" };
    }

    const record = await prisma.emailVerification.findUnique({
      where: { id: verificationId },
      select: OTP_STATE_SELECT,
    });

    return { status: classifyUnavailableOtp(record, now) };
  }

  /**
   * Atomically consumes the OTP and verifies the user.
   * Concurrency-safe: matches only an unconsumed, unexpired record whose code still
   * equals the submitted one (guards against a concurrent rotation or consumption).
   */
  async consumeVerificationAndVerifyUser(
    userId: string,
    verificationId: string,
    otpHash: string,
  ) {
    return prisma.$transaction(async (tx) => {
      const now = new Date();

      const verification = await tx.emailVerification.updateMany({
        where: {
          id: verificationId,
          userId,
          otpHash,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          consumedAt: now,
        },
      });

      if (verification.count !== 1) {
        return false;
      }

      await tx.user.update({
        where: { id: userId },
        data: {
          isEmailVerified: true,
          verifiedAt: now,
        },
      });

      return true;
    });
  }


    /**
   * Creates a new user session with the hashed refresh token and client metadata.
   */
  async createSession(data: {
    userId: string;
    tokenHash: string;
    userAgent?: string | null;
    ipAddress?: string | null;
    expiresAt: Date;
  }) {
    return prisma.session.create({
      data: {
        userId: data.userId,
        tokenHash: data.tokenHash,
        userAgent: data.userAgent,
        ipAddress: data.ipAddress,
        expiresAt: data.expiresAt,
      },
    });
  }

  /**
   * Finds a session by its token hash, including the associated user.
   */
  async findSessionByTokenHash(tokenHash: string) {
    return prisma.session.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
  }

  /**
   * Concurrency-safe session rotation.
   * Atomically revokes the old session ONLY IF it has not yet been revoked (revokedAt: null).
   * If two requests attempt to rotate the same token concurrently, exactly ONE gets count === 1.
   * The other gets count === 0 and returns null (preventing duplicate rotation).
   */
  async rotateSession(
    oldSessionId: string,
    newSessionData: {
      userId: string;
      tokenHash: string;
      userAgent?: string | null;
      ipAddress?: string | null;
      expiresAt: Date;
    },
  ) {
    return prisma.$transaction(async (tx) => {
      const now = new Date();

      // Atomic claim: only succeeds if revokedAt is currently null
      const updated = await tx.session.updateMany({
        where: {
          id: oldSessionId,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });

      // If count !== 1, a concurrent request already rotated/revoked this session
      if (updated.count !== 1) {
        return null;
      }

      // Create the fresh rotated session record
      const newSession = await tx.session.create({
        data: {
          userId: newSessionData.userId,
          tokenHash: newSessionData.tokenHash,
          userAgent: newSessionData.userAgent,
          ipAddress: newSessionData.ipAddress,
          expiresAt: newSessionData.expiresAt,
        },
      });

      return newSession;
    });
  }

  /**
   * Revokes all active sessions for a user (triggered on reuse detection).
   */
  async revokeAllUserSessions(userId: string) {
    return prisma.$transaction(async (tx) => {
      const revoked = await tx.session.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: new Date(),
        },
      });

      // Invalidate every access token issued so far, atomically with the revocation
      await tx.user.update({
        where: { id: userId },
        data: { tokenVersion: { increment: 1 } },
      });

      return revoked;
    });
  }

  /**
   * Revokes a single session by its token hash (used for single-device logout).
   * Idempotent: only updates if revokedAt is currently null.
   */
  async revokeSessionByTokenHash(tokenHash: string) {
    return prisma.session.updateMany({
      where: {
        tokenHash,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
    });
  }

  /**
   * Issues a password reset OTP without resetting an active attempt budget.
   * Same policy as issueVerificationOtp: serialized per user; refuse while the active
   * code is exhausted (LOCKED) or was emailed too recently (COOLDOWN), otherwise rotate
   * it in place (ROTATED); with no active code, invalidate stale codes and create a fresh
   * record (ISSUED).
   */
  async issuePasswordResetOtp(
    userId: string,
    data: {
      otpHash: string;
      expiresAt: Date;
    },
  ): Promise<OtpIssueResult> {
    return prisma.$transaction(async (tx) => {
      const now = new Date();

      await tx.$queryRaw`SELECT id FROM "users" WHERE id = ${userId} FOR UPDATE`;

      const active = await tx.passwordReset.findFirst({
        where: { userId, consumedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: "desc" },
        select: ACTIVE_OTP_REISSUE_SELECT,
      });

      if (active) {
        const refused = classifyActiveOtpForReissue(active, now);
        if (refused) return { status: refused };

        const rotated = await tx.passwordReset.updateMany({
          where: {
            id: active.id,
            consumedAt: null,
            attempts: { lt: tx.passwordReset.fields.maxAttempts },
          },
          data: { otpHash: data.otpHash, expiresAt: data.expiresAt, sentAt: now },
        });
        return { status: rotated.count === 1 ? "ROTATED" : "LOCKED" };
      }

      await tx.passwordReset.updateMany({
        where: { userId, consumedAt: null },
        data: { consumedAt: now },
      });

      await tx.passwordReset.create({
        data: {
          userId,
          otpHash: data.otpHash,
          expiresAt: data.expiresAt,
          // Same (application) clock as the cooldown comparison and expiresAt
          sentAt: now,
        },
      });

      return { status: "ISSUED" };
    }, { maxWait: 10000, timeout: 15000 });
  }


    /**
   * Finds a user along with their latest unconsumed password reset record.
   */
  async findUserWithLatestPasswordReset(email: string) {
    return prisma.user.findUnique({
      where: { email },
      include: {
        passwordResets: {
          where: { consumedAt: null },
          orderBy: { createdAt: "desc" },
          take: 1,
        },
      },
    });
  }

  /**
   * Atomically reserves one attempt on a password reset OTP before the code is checked.
   * Same guarantees as claimVerificationAttempt.
   */
  async claimPasswordResetAttempt(
    resetId: string,
  ): Promise<OtpAttemptClaimResult> {
    const now = new Date();

    const claimed = await prisma.passwordReset.updateMany({
      where: {
        id: resetId,
        consumedAt: null,
        expiresAt: { gt: now },
        attempts: { lt: prisma.passwordReset.fields.maxAttempts },
      },
      data: { attempts: { increment: 1 } },
    });

    if (claimed.count === 1) {
      return { status: "CLAIMED" };
    }

    const record = await prisma.passwordReset.findUnique({
      where: { id: resetId },
      select: OTP_STATE_SELECT,
    });

    return { status: classifyUnavailableOtp(record, now) };
  }

  /**
   * Complete Password Reset Transaction:
   * 1. Atomically consumes the OTP, matching only an unconsumed, unexpired record whose
   *    code still equals the submitted one (concurrency defense: count must be 1).
   * 2. Updates the user's passwordHash.
   * 3. Revokes all active sessions across all devices for this user.
   */
  async completePasswordReset(
    userId: string,
    resetId: string,
    otpHash: string,
    newPasswordHash: string,
  ) {
    return prisma.$transaction(async (tx) => {
      const now = new Date();

      // 1. Atomically consume the OTP
      const resetResult = await tx.passwordReset.updateMany({
        where: {
          id: resetId,
          userId,
          otpHash,
          consumedAt: null,
          expiresAt: { gt: now },
        },
        data: {
          consumedAt: now,
        },
      });

      if (resetResult.count !== 1) {
        return false;
      }

      // 2. Update user's passwordHash and invalidate all issued access tokens
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash: newPasswordHash,
          tokenVersion: { increment: 1 },
        },
      });

      // 3. Revoke all active sessions for this user across all devices
      await tx.session.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });

      return true;
    });
  }

  /**
   * Retrieves only the user's passwordHash by userId.
   */
  async findUserPasswordHashById(userId: string) {
    return prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        passwordHash: true,
      },
    });
  }

  /**
   * Atomically updates user's passwordHash and revokes all active sessions.
   */
  async updatePasswordAndRevokeSessions(
    userId: string,
    newPasswordHash: string,
  ) {
    return prisma.$transaction(async (tx) => {
      const now = new Date();

      // 1. Update password hash and invalidate all issued access tokens
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash: newPasswordHash,
          tokenVersion: { increment: 1 },
        },
      });

      // 2. Revoke all currently active sessions for this user
      await tx.session.updateMany({
        where: {
          userId,
          revokedAt: null,
        },
        data: {
          revokedAt: now,
        },
      });
    });
  }

  // ─── Retention cleanup (DATA-07) ───────────────────────────────────────────
  // Each method is a single bulk DELETE with a strict `expiresAt < cutoff` boundary; nothing
  // is loaded into memory. Idempotent, so concurrent runs from several instances are safe.

  /**
   * Deletes sessions whose `expiresAt` is before `cutoff`, whether revoked or not.
   * Safe for reuse detection: refreshSession verifies the refresh JWT's own expiry before
   * looking up the session, and Session.expiresAt equals that JWT's `exp`, so an expired row
   * can never be used again. Unexpired revoked rows are kept, because reuse detection needs them.
   */
  async deleteExpiredSessions(cutoff: Date): Promise<number> {
    const result = await prisma.session.deleteMany({
      where: { expiresAt: { lt: cutoff } },
    });
    return result.count;
  }

  /**
   * Deletes email verification OTP records whose `expiresAt` is before `cutoff`, consumed or
   * not. Expired records are never read by issuance, attempt, or consumption logic.
   */
  async deleteExpiredEmailVerifications(cutoff: Date): Promise<number> {
    const result = await prisma.emailVerification.deleteMany({
      where: { expiresAt: { lt: cutoff } },
    });
    return result.count;
  }

  /**
   * Deletes password reset OTP records whose `expiresAt` is before `cutoff`, consumed or not.
   * Expired records are never read by issuance, attempt, or consumption logic.
   */
  async deleteExpiredPasswordResets(cutoff: Date): Promise<number> {
    const result = await prisma.passwordReset.deleteMany({
      where: { expiresAt: { lt: cutoff } },
    });
    return result.count;
  }
}

export const authRepository = new AuthRepository();

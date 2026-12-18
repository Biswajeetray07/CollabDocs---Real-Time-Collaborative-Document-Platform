import { prisma } from "../../lib/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import {
  OTP_RESEND_COOLDOWN_MS,
  REGISTRATION_CODE_TTL_MS,
  REGISTRATION_TTL_MS,
} from "./auth.constants.js";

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

// ─── Pending registrations ───────────────────────────────────────────────────

/** The account owner and sign-up data the service needs after a pending-registration write. */
export interface PendingRegistrationContact {
  id: string;
  email: string;
  name: string | null;
}

export type CreatePendingRegistrationResult =
  | { status: "CREATED"; registration: PendingRegistrationContact }
  /** A verified account already uses this email. */
  | { status: "ACCOUNT_EXISTS" }
  /** A code went to this email less than OTP_RESEND_COOLDOWN_MS ago (any sign-up for it). */
  | { status: "COOLDOWN"; retryAfterMs: number };

export type RotateRegistrationCodeResult =
  /** A new code is stored (attempts kept while the old code was still active). */
  | {
      status: "ROTATED";
      registration: PendingRegistrationContact;
      codeExpiresAt: Date;
    }
  /** No live sign-up for this token (never existed, expired, or already completed). */
  | { status: "NOT_FOUND" }
  /** The active code used up its attempts; a new one only after it expires. */
  | { status: "LOCKED"; retryAfterMs: number }
  /** The current code was emailed less than OTP_RESEND_COOLDOWN_MS ago. */
  | { status: "COOLDOWN"; retryAfterMs: number };

export type CompleteRegistrationResult =
  | {
      status: "COMPLETED";
      user: { id: string; email: string; name: string | null; tokenVersion: number };
    }
  /** The sign-up row or its code changed since it was checked (completed, rotated, expired). */
  | { status: "CODE_UNAVAILABLE" }
  /** Another sign-up for this email finished first; this one was discarded. */
  | { status: "ACCOUNT_EXISTS" };

/**
 * Serializes every registration write for one email (create, complete) inside the current
 * transaction, so the cooldown check and account creation cannot race. A transaction-scoped
 * advisory lock: released on commit or rollback. $executeRaw, because the lock function
 * returns `void`, which $queryRaw cannot read.
 */
async function lockRegistrationEmail(tx: Prisma.TransactionClient, email: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`registration:${email}`}, 0))`;
}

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

  // ─── Pending registrations ─────────────────────────────────────────────────

  /**
   * Starts a sign-up: stores the email, password hash, name and the first code under the
   * browser's token hash. Serialized per email.
   * - A verified account already uses the email: ACCOUNT_EXISTS, nothing stored.
   * - A code was emailed for this email (by any live sign-up) less than
   *   OTP_RESEND_COOLDOWN_MS ago: COOLDOWN, nothing stored (SEC-01: stops inbox flooding).
   * - Otherwise CREATED. An account created before verification existed (unverified user
   *   row) does not block a sign-up; completing it upgrades that row.
   */
  async createPendingRegistration(data: {
    email: string;
    passwordHash: string;
    name?: string;
    tokenHash: string;
    otpHash: string;
  }): Promise<CreatePendingRegistrationResult> {
    return prisma.$transaction(async (tx): Promise<CreatePendingRegistrationResult> => {
      await lockRegistrationEmail(tx, data.email);
      // Taken after the lock, so a sign-up that waited sees the one before it as "just sent"
      const now = new Date();

      const verified = await tx.user.findFirst({
        where: { email: data.email, isEmailVerified: true },
        select: { id: true },
      });
      if (verified) return { status: "ACCOUNT_EXISTS" };

      const lastSent = await tx.pendingRegistration.findFirst({
        where: { email: data.email, expiresAt: { gt: now } },
        orderBy: { sentAt: "desc" },
        select: { sentAt: true },
      });
      if (lastSent) {
        const elapsed = now.getTime() - lastSent.sentAt.getTime();
        if (elapsed < OTP_RESEND_COOLDOWN_MS) {
          return { status: "COOLDOWN", retryAfterMs: OTP_RESEND_COOLDOWN_MS - elapsed };
        }
      }

      const registration = await tx.pendingRegistration.create({
        data: {
          email: data.email,
          passwordHash: data.passwordHash,
          name: data.name ?? null,
          tokenHash: data.tokenHash,
          otpHash: data.otpHash,
          codeExpiresAt: new Date(now.getTime() + REGISTRATION_CODE_TTL_MS),
          sentAt: now,
          expiresAt: new Date(now.getTime() + REGISTRATION_TTL_MS),
        },
        select: { id: true, email: true, name: true },
      });

      return { status: "CREATED", registration };
    }, { maxWait: 10000, timeout: 15000 });
  }

  /** The sign-up a browser's token belongs to, live or expired; null when there is none. */
  async findPendingRegistrationByTokenHash(tokenHash: string) {
    return prisma.pendingRegistration.findUnique({
      where: { tokenHash },
    });
  }

  /**
   * Atomically reserves one attempt on a sign-up's current code before it is checked: a
   * single conditional UPDATE (sign-up and code unexpired, attempts left), so concurrent
   * submissions can never exceed maxAttempts in total.
   * Refusals, in order: NOT_FOUND (sign-up gone or expired), EXPIRED (code expired; a resend
   * gives a new one), EXHAUSTED (attempts used up on a still-active code).
   */
  async claimPendingRegistrationAttempt(id: string): Promise<OtpAttemptClaimResult> {
    const now = new Date();

    const claimed = await prisma.pendingRegistration.updateMany({
      where: {
        id,
        expiresAt: { gt: now },
        codeExpiresAt: { gt: now },
        attempts: { lt: prisma.pendingRegistration.fields.maxAttempts },
      },
      data: { attempts: { increment: 1 } },
    });
    if (claimed.count === 1) return { status: "CLAIMED" };

    const record = await prisma.pendingRegistration.findUnique({
      where: { id },
      select: { expiresAt: true, codeExpiresAt: true, attempts: true, maxAttempts: true },
    });
    if (!record || record.expiresAt <= now) return { status: "NOT_FOUND" };
    if (record.codeExpiresAt <= now) return { status: "EXPIRED" };
    if (record.attempts >= record.maxAttempts) return { status: "EXHAUSTED" };
    // Claimable again by now: its state changed underneath us. Refuse rather than grant an
    // unaccounted attempt.
    return { status: "NOT_FOUND" };
  }

  /**
   * "Resend code" for the sign-up behind `tokenHash`, with the same rules as other codes:
   * - still-active code with its attempts used up: LOCKED until it expires;
   * - current code emailed less than OTP_RESEND_COOLDOWN_MS ago: COOLDOWN;
   * - otherwise the code is replaced (ROTATED). Its attempt count is kept while the old code
   *   was still active, so resending never resets the guessing budget; an expired code is
   *   replaced with a full budget.
   * The new code never outlives the sign-up itself. Serialized per sign-up (row lock).
   */
  async rotatePendingRegistrationCode(
    tokenHash: string,
    otpHash: string,
  ): Promise<RotateRegistrationCodeResult> {
    return prisma.$transaction(async (tx): Promise<RotateRegistrationCodeResult> => {
      const locked = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM "pending_registrations" WHERE "tokenHash" = ${tokenHash} FOR UPDATE`;
      if (locked.length === 0) return { status: "NOT_FOUND" };
      // Taken after the row lock, so a resend that waited sees the one before it as "just sent"
      const now = new Date();

      const current = await tx.pendingRegistration.findUnique({
        where: { id: locked[0].id },
        select: {
          id: true,
          email: true,
          name: true,
          codeExpiresAt: true,
          attempts: true,
          maxAttempts: true,
          sentAt: true,
          expiresAt: true,
        },
      });
      if (!current || current.expiresAt <= now) return { status: "NOT_FOUND" };

      const codeActive = current.codeExpiresAt > now;
      if (codeActive && current.attempts >= current.maxAttempts) {
        return {
          status: "LOCKED",
          retryAfterMs: current.codeExpiresAt.getTime() - now.getTime(),
        };
      }

      const elapsed = now.getTime() - current.sentAt.getTime();
      if (elapsed < OTP_RESEND_COOLDOWN_MS) {
        return { status: "COOLDOWN", retryAfterMs: OTP_RESEND_COOLDOWN_MS - elapsed };
      }

      const codeExpiresAt = new Date(
        Math.min(now.getTime() + REGISTRATION_CODE_TTL_MS, current.expiresAt.getTime()),
      );

      await tx.pendingRegistration.update({
        where: { id: current.id },
        data: {
          otpHash,
          codeExpiresAt,
          sentAt: now,
          ...(codeActive ? {} : { attempts: 0 }),
        },
      });

      return {
        status: "ROTATED",
        registration: { id: current.id, email: current.email, name: current.name },
        codeExpiresAt,
      };
    }, { maxWait: 10000, timeout: 15000 });
  }

  /**
   * Finishes a sign-up whose code was just checked, in one transaction serialized per email:
   * 1. Consumes the sign-up, only if it still holds the checked code and neither it nor the
   *    code has expired (a concurrent rotation or completion makes this fail).
   * 2. Creates the verified user, or upgrades a pre-existing unverified user row in place
   *    (same id; its old password-reset codes are invalidated). A verified account that
   *    appeared meanwhile wins: ACCOUNT_EXISTS.
   * 3. Deletes every other sign-up for the email.
   */
  async completePendingRegistration(
    id: string,
    otpHash: string,
  ): Promise<CompleteRegistrationResult> {
    try {
      return await prisma.$transaction(async (tx): Promise<CompleteRegistrationResult> => {
        const registration = await tx.pendingRegistration.findUnique({
          where: { id },
          select: { email: true, passwordHash: true, name: true },
        });
        if (!registration) return { status: "CODE_UNAVAILABLE" };

        await lockRegistrationEmail(tx, registration.email);
        const now = new Date();

        const consumed = await tx.pendingRegistration.deleteMany({
          where: {
            id,
            otpHash,
            codeExpiresAt: { gt: now },
            expiresAt: { gt: now },
          },
        });
        if (consumed.count !== 1) return { status: "CODE_UNAVAILABLE" };

        // Every other sign-up for this email ends here, whichever way this one goes.
        await tx.pendingRegistration.deleteMany({ where: { email: registration.email } });

        const existing = await tx.user.findUnique({
          where: { email: registration.email },
          select: { id: true, isEmailVerified: true, name: true },
        });
        if (existing?.isEmailVerified) return { status: "ACCOUNT_EXISTS" };

        if (existing) {
          // Account created before sign-ups required verification: upgrade it in place.
          const upgraded = await tx.user.updateMany({
            where: { id: existing.id, isEmailVerified: false },
            data: {
              passwordHash: registration.passwordHash,
              name: registration.name ?? existing.name,
              isEmailVerified: true,
              verifiedAt: now,
              tokenVersion: { increment: 1 },
            },
          });
          if (upgraded.count !== 1) return { status: "ACCOUNT_EXISTS" };

          await tx.passwordReset.updateMany({
            where: { userId: existing.id, consumedAt: null },
            data: { consumedAt: now },
          });

          const user = await tx.user.findUniqueOrThrow({
            where: { id: existing.id },
            select: { id: true, email: true, name: true, tokenVersion: true },
          });
          return { status: "COMPLETED", user };
        }

        const user = await tx.user.create({
          data: {
            email: registration.email,
            passwordHash: registration.passwordHash,
            name: registration.name,
            isEmailVerified: true,
            verifiedAt: now,
          },
          select: { id: true, email: true, name: true, tokenVersion: true },
        });
        return { status: "COMPLETED", user };
      }, { maxWait: 10000, timeout: 15000 });
    } catch (error) {
      // Defensive: the email lock already serializes completions, but a unique-email race
      // with any other writer still resolves to "account exists", never a 500.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return { status: "ACCOUNT_EXISTS" };
      }
      throw error;
    }
  }

  // ─── Sessions ──────────────────────────────────────────────────────────────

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

  // ─── Password reset ────────────────────────────────────────────────────────

  /**
   * Issues a password reset OTP without resetting an active attempt budget.
   * Serialized per user; refuse while the active code is exhausted (LOCKED) or was emailed
   * too recently (COOLDOWN), otherwise rotate it in place (ROTATED); with no active code,
   * invalidate stale codes and create a fresh record (ISSUED).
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
   * A single conditional UPDATE (attempts < maxAttempts, unconsumed, unexpired) so
   * concurrent submissions can never exceed maxAttempts in total.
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
   * Deletes sign-ups whose 24-hour window (`expiresAt`) ended before `cutoff`. Expired
   * sign-ups are never accepted by verify, resend or the cooldown check.
   */
  async deleteExpiredPendingRegistrations(cutoff: Date): Promise<number> {
    const result = await prisma.pendingRegistration.deleteMany({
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

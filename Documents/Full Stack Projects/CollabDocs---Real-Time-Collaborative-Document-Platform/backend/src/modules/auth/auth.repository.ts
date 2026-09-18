import { prisma } from "../../lib/prisma.js";
import { Prisma } from "../../generated/prisma/client.js";
import { ConflictError } from "../../errors/app.error.js";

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
   * For existing unverified users:
   * Invalidates previous unconsumed OTPs and issues a fresh verification OTP atomically.
   */
  async replaceVerificationOtp(
    userId: string,
    data: {
      otpHash: string;
      expiresAt: Date;
    },
  ) {
    return prisma.$transaction(async (tx) => {
      // Invalidate any active, unconsumed OTPs for this user
      await tx.emailVerification.updateMany({
        where: {
          userId,
          consumedAt: null,
        },
        data: {
          consumedAt: new Date(),
        },
      });

      // Insert new active OTP record
      return tx.emailVerification.create({
        data: {
          userId,
          otpHash: data.otpHash,
          expiresAt: data.expiresAt,
        },
      });
    });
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
   * Increments the attempt counter when an invalid OTP is submitted.
   */
  async incrementVerificationAttempts(verificationId: string) {
    return prisma.emailVerification.update({
      where: { id: verificationId },
      data: {
        attempts: { increment: 1 },
      },
    });
  }

  /**
   * Atomically consumes the OTP and verifies the user.
   * Concurrency-safe: if already consumed in a parallel request, count !== 1.
   */
  async consumeVerificationAndVerifyUser(
    userId: string,
    verificationId: string,
  ) {
    return prisma.$transaction(async (tx) => {
      const now = new Date();

      const verification = await tx.emailVerification.updateMany({
        where: {
          id: verificationId,
          userId,
          consumedAt: null,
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
    return prisma.session.updateMany({
      where: {
        userId,
        revokedAt: null,
      },
      data: {
        revokedAt: new Date(),
      },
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
   * Atomically invalidates any active password reset OTPs for the user
   * and creates a fresh reset record.
   */
  async createOrReplacePasswordResetOtp(
    userId: string,
    data: {
      otpHash: string;
      expiresAt: Date;
    },
  ) {
    return prisma.$transaction(async (tx) => {
      const now = new Date();

      // 1. Invalidate any existing active reset OTPs for this user
      await tx.passwordReset.updateMany({
        where: {
          userId,
          consumedAt: null,
        },
        data: {
          consumedAt: now,
        },
      });

      // 2. Insert the fresh reset OTP record
      return tx.passwordReset.create({
        data: {
          userId,
          otpHash: data.otpHash,
          expiresAt: data.expiresAt,
        },
      });
    });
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
   * Increments the attempt counter on a password reset record.
   */
  async incrementPasswordResetAttempts(resetId: string) {
    return prisma.passwordReset.update({
      where: { id: resetId },
      data: {
        attempts: { increment: 1 },
      },
    });
  }

  /**
   * Complete Password Reset Transaction:
   * 1. Atomically consumes the OTP (concurrency defense: count must be 1).
   * 2. Updates the user's passwordHash.
   * 3. Revokes all active sessions across all devices for this user.
   */
  async completePasswordReset(
    userId: string,
    resetId: string,
    newPasswordHash: string,
  ) {
    return prisma.$transaction(async (tx) => {
      const now = new Date();

      // 1. Atomically consume the OTP (only succeeds if consumedAt is null)
      const resetResult = await tx.passwordReset.updateMany({
        where: {
          id: resetId,
          userId,
          consumedAt: null,
        },
        data: {
          consumedAt: now,
        },
      });

      if (resetResult.count !== 1) {
        return false;
      }

      // 2. Update user's passwordHash
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash: newPasswordHash,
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

      // 1. Update password hash
      await tx.user.update({
        where: { id: userId },
        data: {
          passwordHash: newPasswordHash,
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
}

export const authRepository = new AuthRepository();

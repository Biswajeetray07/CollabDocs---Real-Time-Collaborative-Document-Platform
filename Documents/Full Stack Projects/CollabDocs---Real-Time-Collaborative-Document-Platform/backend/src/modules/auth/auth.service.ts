import { authRepository } from "./auth.repository.js";
import { emailService } from "../../service/email/email.service.js";
import {
  ConflictError,
  BadRequestError,
  UnauthorizedError,
  ForbiddenError,
  NotFoundError,
} from "../../errors/app.error.js";
import { hashPassword, comparePassword } from "../../lib/password.js";
import { generateOTP, hashOTP } from "../../lib/otp.js";
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
  hashToken,
} from "../../lib/jwt.js";
import type {
  RegisterInput,
  ResendVerificationInput,
  VerifyEmailInput,
  LoginInput,
  ForgotPasswordInput,
  ResetPasswordInput,
  ChangePasswordInput,
} from "./auth.validator.js";

export class AuthService {
  /**
   * User Registration Workflow
   * - No existing user: creates unverified user + initial verification record atomically, sends OTP email.
   * - Existing verified user: throws ConflictError (409).
   * - Existing unverified user: returns VERIFICATION_REQUIRED informing the client to verify or request a new code.
   *   (Does NOT generate OTP, replace verification record, or send an email).
   */
  async register(input: RegisterInput) {
    // 1. Check if an account already exists (input is already normalized by Zod)
    const existingUser = await authRepository.findUserByEmail(input.email);

    if (existingUser) {
      // Case A: User exists and is already verified -> 409 Conflict
      if (existingUser.isEmailVerified) {
        throw new ConflictError("An account with this email already exists");
      }

      // Case B: Existing unverified account
      // Return VERIFICATION_REQUIRED without generating new OTP or sending email
      return {
        status: "VERIFICATION_REQUIRED" as const,
        message:
          "An account with this email already exists but is not verified. Please verify your email or request a new verification code.",
        email: existingUser.email,
      };
    }

    // Case C: Brand new user registration
    const passwordHash = await hashPassword(input.password);
    const otp = generateOTP();
    const otpHash = hashOTP(otp);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Atomic transaction: creates User + initial EmailVerification record
    const { user } = await authRepository.createUserWithVerification({
      email: input.email,
      passwordHash,
      name: input.name,
      otpHash,
      expiresAt,
    });

    // Send verification email strictly AFTER database commit (Rule #15)
    await emailService.sendVerificationOTP(
      user.email,
      user.name || "CollabDocs User",
      otp,
    );

    return {
      status: "USER_CREATED" as const,
      message:
        "Registration successful. Please check your email for your verification code.",
      email: user.email,
    };
  }

  /**
   * Resend Verification OTP Workflow
   * Explicitly requests a new verification OTP for an existing unverified account.
   */
  async resendVerification(input: ResendVerificationInput) {
    const user = await authRepository.findUserByEmail(input.email);

    // If user does not exist or is already verified:
    // Return generic message to prevent email enumeration. Do NOT generate or send OTP.
    if (!user || user.isEmailVerified) {
      return {
        message:
          "If an unverified account exists with this email, we'll send a verification code.",
      };
    }

    // User exists and is unverified:
    const otp = generateOTP();
    const otpHash = hashOTP(otp);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Atomically invalidate old OTPs and create a fresh one
    await authRepository.replaceVerificationOtp(user.id, {
      otpHash,
      expiresAt,
    });

    // Send email strictly AFTER database commit (Rule #15)
    await emailService.sendVerificationOTP(
      user.email,
      user.name || "CollabDocs User",
      otp,
    );

    return {
      message:
        "If an unverified account exists with this email, we'll send a new verification code.",
    };
  }

  /**
   * Email Verification Workflow
   */
  async verifyEmail(input: VerifyEmailInput) {
    // 1. User exists & 3. Verification exists & 5. OTP not consumed
    const user = await authRepository.findUserWithLatestVerification(
      input.email,
    );

    if (!user) {
      throw new BadRequestError("Invalid or expired verification code");
    }

    // 2. User is unverified
    if (user.isEmailVerified) {
      return {
        message: "Email is already verified. You can log in.",
      };
    }

    const verification = user.verifications[0];
    if (!verification) {
      throw new BadRequestError("Invalid or expired verification code");
    }

    // 6. Attempts not exhausted (maxAttempts = 5)
    if (verification.attempts >= verification.maxAttempts) {
      throw new BadRequestError(
        "Too many failed attempts. Please request a new verification code.",
      );
    }

    // 4. OTP not expired (10 min expiry)
    if (new Date() >= verification.expiresAt) {
      throw new BadRequestError(
        "Verification code has expired. Please request a new one.",
      );
    }

    // 7. OTP matches
    const inputHash = hashOTP(input.otp);
    if (inputHash !== verification.otpHash) {
      // Record failed attempt in DB
      await authRepository.incrementVerificationAttempts(verification.id);
      throw new BadRequestError("Invalid verification code");
    }

    // 8. Atomically consume OTP + verify user
    const success = await authRepository.consumeVerificationAndVerifyUser(
      user.id,
      verification.id,
    );

    if (!success) {
      throw new BadRequestError(
        "Verification code has already been used or is invalid.",
      );
    }

    return {
      message: "Email verified successfully. You can now log in.",
    };
  }

  /**
   * User Login Workflow
   */
  async login(
    input: LoginInput,
    meta?: { userAgent?: string | null; ipAddress?: string | null },
  ) {
    const user = await authRepository.findUserByEmail(input.email);
    if (!user) {
      throw new UnauthorizedError("Invalid email or password");
    }

    const isPasswordValid = await comparePassword(
      input.password,
      user.passwordHash,
    );
    if (!isPasswordValid) {
      throw new UnauthorizedError("Invalid email or password");
    }

    if (!user.isEmailVerified) {
      throw new ForbiddenError(
        "Please verify your email address before logging in.",
      );
    }

    const accessToken = signAccessToken({ userId: user.id });
    const refreshToken = signRefreshToken({ userId: user.id });
    const tokenHash = hashToken(refreshToken);

    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    await authRepository.createSession({
      userId: user.id,
      tokenHash,
      userAgent: meta?.userAgent,
      ipAddress: meta?.ipAddress,
      expiresAt,
    });

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
      },
    };
  }

  /**
   * Refresh Session Workflow (with Concurrency-Safe Rotation & Reuse Detection)
   * 1. Validates JWT signature of incoming refresh token
   * 2. Computes SHA-256 tokenHash to lookup Session
   * 3. Detects reuse (revokedAt != null) -> revokes ALL sessions for user
   * 4. Checks session expiration
   * 5. Atomically revokes old session (only if revokedAt is null) and generates new session
   * 6. Returns new accessToken and rotated refreshToken
   */
  async refreshSession(
    refreshToken: string,
    meta?: { userAgent?: string | null; ipAddress?: string | null },
  ) {
    if (!refreshToken) {
      throw new UnauthorizedError("Refresh token is required");
    }

    // 1. Verify JWT signature & expiration
    try {
      verifyRefreshToken(refreshToken);
    } catch {
      throw new UnauthorizedError("Invalid or expired refresh token");
    }

    // 2. Hash token to lookup session in DB
    const tokenHash = hashToken(refreshToken);
    const session = await authRepository.findSessionByTokenHash(tokenHash);

    if (!session) {
      throw new UnauthorizedError("Invalid refresh token");
    }

    if (session.revokedAt !== null) {
      // Outside grace window: true token replay / theft attempt!
      await authRepository.revokeAllUserSessions(session.userId);
      throw new UnauthorizedError(
        "Security alert: Refresh token reuse detected. All sessions have been terminated. Please log in again.",
      );
    }

    // 4. Expiration check
    if (new Date() >= session.expiresAt) {
      throw new UnauthorizedError("Session has expired. Please log in again.");
    }

    // 5. User existence check
    if (!session.user || !session.user.isEmailVerified) {
      throw new UnauthorizedError("User not found or unverified");
    }

    // 6. Generate new rotated tokens
    const newAccessToken = signAccessToken({ userId: session.userId });
    const newRefreshToken = signRefreshToken({ userId: session.userId });
    const newTokenHash = hashToken(newRefreshToken);
    const newExpiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

    // 7. Concurrency-Safe Rotation:
    // Atomically claims the session (sets revokedAt = now WHERE revokedAt IS NULL)
    // If two requests arrive at the exact same millisecond, only ONE succeeds.
    const rotatedSession = await authRepository.rotateSession(session.id, {
      userId: session.userId,
      tokenHash: newTokenHash,
      userAgent: meta?.userAgent,
      ipAddress: meta?.ipAddress,
      expiresAt: newExpiresAt,
    });

    if (!rotatedSession) {
      // Another concurrent request already claimed/rotated this token
      throw new UnauthorizedError(
        "Session was already refreshed concurrently. Please retry with the latest token.",
      );
    }

    return {
      accessToken: newAccessToken,
      refreshToken: newRefreshToken,
    };
  }

  /**
   * User Logout Workflow
   * Revokes the current session in the database if a refresh token is provided.
   * Idempotent: always succeeds even if the token is missing or already revoked.
   */
  async logout(refreshToken?: string) {
    if (!refreshToken) {
      return { message: "Logged out successfully" };
    }

    const tokenHash = hashToken(refreshToken);
    await authRepository.revokeSessionByTokenHash(tokenHash);

    return { message: "Logged out successfully" };
  }


    /**
   * Forgot Password Workflow
   * 1. Looks up user by email.
   * 2. If user doesn't exist: returns generic success message (anti-enumeration).
   * 3. If user exists:
   *    - Generates a 6-digit OTP and hashes it (SHA-256).
   *    - Sets a 10-minute expiry.
   *    - Atomically invalidates old reset OTPs and saves the new one.
   *    - Sends the password reset email post-commit.
   * 4. Returns the exact same generic message.
   */
  async forgotPassword(input: ForgotPasswordInput) {
    const user = await authRepository.findUserByEmail(input.email);

    const genericResponse = {
      message:
        "If an account exists with this email, we have sent password reset instructions.",
    };

    // If user does not exist, return generic message without sending email
    if (!user) {
      return genericResponse;
    }

    const otp = generateOTP();
    const otpHash = hashOTP(otp);
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // 1. Atomically invalidate previous active reset OTPs and create the new one
    await authRepository.createOrReplacePasswordResetOtp(user.id, {
      otpHash,
      expiresAt,
    });

    // 2. Send email strictly AFTER database transaction commits (Rule #15)
    await emailService.sendPasswordResetOTP(
      user.email,
      user.name || "CollabDocs User",
      otp,
    );

    return genericResponse;
  }
  

    /**
   * Reset Password Workflow
   */
  async resetPassword(input: ResetPasswordInput) {
    // 1. Find user along with their latest active reset record
    const user = await authRepository.findUserWithLatestPasswordReset(input.email);

    if (!user) {
      throw new BadRequestError("Invalid or expired verification code");
    }

    const resetRecord = user.passwordResets[0];
    if (!resetRecord) {
      throw new BadRequestError("Invalid or expired verification code");
    }

    // 2. Check if attempts are exhausted (max 5 attempts)
    if (resetRecord.attempts >= resetRecord.maxAttempts) {
      throw new BadRequestError(
        "Too many failed attempts. Please request a new verification code.",
      );
    }

    // 3. Check expiration (10 min expiry)
    if (new Date() >= resetRecord.expiresAt) {
      throw new BadRequestError(
        "Verification code has expired. Please request a new one.",
      );
    }

    // 4. Verify OTP hash
    const inputHash = hashOTP(input.otp);
    if (inputHash !== resetRecord.otpHash) {
      // Record failed attempt in DB
      await authRepository.incrementPasswordResetAttempts(resetRecord.id);
      throw new BadRequestError("Invalid verification code");
    }

    // 5. Hash the new password
    const newPasswordHash = await hashPassword(input.newPassword);

    // 6. Atomically consume OTP + update password + revoke all sessions
    const success = await authRepository.completePasswordReset(
      user.id,
      resetRecord.id,
      newPasswordHash,
    );

    if (!success) {
      throw new BadRequestError(
        "Verification code has already been used or is invalid.",
      );
    }

    return {
      message: "Password reset successfully. Please log in again.",
    };
  }

  /**
   * Change Password Workflow
   * 1. Fetches current password hash.
   * 2. Verifies current password with comparePassword().
   * 3. Ensures new password differs from current password.
   * 4. Hashes new password with hashPassword().
   * 5. Atomically updates passwordHash and revokes all active sessions.
   * 6. Returns success message.
   */
  async changePassword(userId: string, input: ChangePasswordInput) {
    // 1. Retrieve user's current passwordHash
    const user = await authRepository.findUserPasswordHashById(userId);
    if (!user) {
      throw new NotFoundError("User not found");
    }

    // 2. Verify current password
    const isCurrentValid = await comparePassword(
      input.currentPassword,
      user.passwordHash,
    );
    if (!isCurrentValid) {
      throw new BadRequestError("Current password is incorrect");
    }

    // 3. Ensure new password differs from current
    if (input.currentPassword === input.newPassword) {
      throw new BadRequestError(
        "New password must be different from current password",
      );
    }

    // 4. Hash new password
    const newPasswordHash = await hashPassword(input.newPassword);

    // 5. Atomically update password and revoke all active sessions
    await authRepository.updatePasswordAndRevokeSessions(
      userId,
      newPasswordHash,
    );

    return {
      message:
        "Password changed successfully. Please log in again with your new password.",
    };
  }
}

export const authService = new AuthService();

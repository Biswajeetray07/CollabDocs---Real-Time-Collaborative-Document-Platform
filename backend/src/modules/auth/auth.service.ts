import { authRepository, type OtpIssueResult, type OtpUnavailableReason } from "./auth.repository.js";
import { emailService } from "../../service/email/email.service.js";
import { ConflictError, BadRequestError, UnauthorizedError, ForbiddenError, NotFoundError} from "../../errors/app.error.js";
import { hashPassword, comparePassword, comparePasswordForMissingUser } from "../../lib/password.js";
import { generateOTP, hashOTP, otpMatches } from "../../lib/otp.js";
import { signAccessToken, signRefreshToken, verifyRefreshToken, hashToken, getTokenExpiresAt,} from "../../lib/jwt.js";
import type { RegisterInput, ResendVerificationInput, VerifyEmailInput, LoginInput, ForgotPasswordInput, ResetPasswordInput, ChangePasswordInput,} from "./auth.validator.js";
import { toRegisterResponseDTO, toAuthMessageDTO, toLoginResult, toRefreshSessionResult, type RegisterResponseDTO, type AuthMessageDTO, type LoginResult, type RefreshSessionResult,} from "./auth.dto.js";
import { authSocketEmitter, type SessionRevocationReason } from "./auth.socket-emitter.js";
import { logger } from "../../lib/logger.js";

type EmailOperation = "VERIFICATION_OTP" | "PASSWORD_RESET_OTP";

/**
 * Starts a post-commit email send WITHOUT awaiting it (best effort): the committed
 * operation's response never waits for, or fails because of, SMTP. Also keeps response
 * timing independent of whether an email was sent (anti-enumeration).
 * Only delivery errors are caught here; callers must invoke this after their DB work.
 * Logs safe fields only: never the recipient, OTP, message body, or SMTP response text.
 */
function sendEmailInBackground(
  operation: EmailOperation,
  userId: string,
  send: () => Promise<void>,
): void {
  const logFailure = (err: unknown) => {
    const e = (err ?? {}) as { name?: unknown; code?: unknown; responseCode?: unknown; command?: unknown };
    logger.error(
      {
        operation,
        userId,
        error: { name: e.name, code: e.code, responseCode: e.responseCode, command: e.command },
      },
      "Email delivery failed after a committed operation",
    );
  };

  try {
    Promise.resolve(send()).catch(logFailure);
  } catch (err) {
    logFailure(err);
  }
}

/**
 * True only when the database now holds a code the user has not been sent yet: a fresh
 * record (ISSUED) or a rotated one (ROTATED). LOCKED and COOLDOWN (SEC-01) changed nothing.
 */
function shouldEmailIssuedOtp(issued: OtpIssueResult): boolean {
  return issued.status === "ISSUED" || issued.status === "ROTATED";
}

/**
 * Post-commit socket disconnection. Must never fail the already-committed operation:
 * the stale access token is rejected on reconnect even if this does not run.
 */
async function disconnectUserSocketsSafely(
  userId: string,
  reason: SessionRevocationReason,
): Promise<void> {
  try {
    await authSocketEmitter.disconnectUserSockets(userId, reason);
  } catch (err) {
    logger.error({ err, userId, reason }, "Failed to disconnect user sockets after session revocation");
  }
}

/**
 * 401 raised by refreshSession. `invalidatesCookie` is true only when the presented
 * refresh token can never succeed again, so the client's cookie should be cleared.
 * Concurrency losers keep the cookie: the winning response carries the rotated one.
 */
export class RefreshSessionError extends UnauthorizedError {
  public readonly invalidatesCookie: boolean;

  constructor(message: string, invalidatesCookie: boolean) {
    super(message);
    this.invalidatesCookie = invalidatesCookie;
  }
}

const OTP_UNAVAILABLE_MESSAGES: Record<OtpUnavailableReason, string> = {
  NOT_FOUND: "Invalid or expired verification code",
  CONSUMED: "Verification code has already been used or is invalid.",
  EXHAUSTED:
    "Too many failed attempts. Please wait a few minutes, then request a new verification code.",
  EXPIRED: "Verification code has expired. Please request a new one.",
};

export class AuthService {
  /**
   * User Registration Workflow
   * - No existing user: creates unverified user + initial verification record atomically, sends OTP email.
   * - Existing verified user: throws ConflictError (409).
   * - Existing unverified user: returns VERIFICATION_REQUIRED informing the client to verify or request a new code.
   *   (Does NOT generate OTP, replace verification record, or send an email).
   */
  async register(input: RegisterInput): Promise<RegisterResponseDTO> {
    // 1. Check if an account already exists (input is already normalized by Zod)
    const existingUser = await authRepository.findUserByEmail(input.email);

    if (existingUser) {
      // Case A: User exists and is already verified -> 409 Conflict
      if (existingUser.isEmailVerified) {
        throw new ConflictError("An account with this email already exists");
      }

      // Case B: Existing unverified account
      // Return VERIFICATION_REQUIRED without generating new OTP or sending email
      return toRegisterResponseDTO({
        status: "VERIFICATION_REQUIRED",
        message:
          "An account with this email already exists but is not verified. Please verify your email or request a new verification code.",
        email: existingUser.email,
      });
    }

    // Case C: Brand new user registration
    const passwordHash = await hashPassword(input.password);
    const otp = generateOTP();
    const otpHash = hashOTP(otp, "email-verification");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Atomic transaction: creates User + initial EmailVerification record
    const { user } = await authRepository.createUserWithVerification({
      email: input.email,
      passwordHash,
      name: input.name,
      otpHash,
      expiresAt,
    });

    // Send verification email strictly AFTER database commit (Rule #15); best effort, not awaited.
    // If it is not delivered, the user recovers via resend-verification.
    sendEmailInBackground("VERIFICATION_OTP", user.id, () =>
      emailService.sendVerificationOTP(user.email, user.name || "CollabDocs User", otp),
    );

    return toRegisterResponseDTO({
      status: "USER_CREATED",
      message:
        "Registration successful. Please check your email for your verification code.",
      email: user.email,
    });
  }

  /**
   * Resend Verification OTP Workflow
   * Explicitly requests a new verification OTP for an existing unverified account.
   */
  async resendVerification(
    input: ResendVerificationInput,
  ): Promise<AuthMessageDTO> {
    const user = await authRepository.findUserByEmail(input.email);

    // If user does not exist or is already verified:
    // Return generic message to prevent email enumeration. Do NOT generate or send OTP.
    if (!user || user.isEmailVerified) {
      return toAuthMessageDTO(
        "If an unverified account exists with this email, we'll send a verification code.",
      );
    }

    // User exists and is unverified:
    const otp = generateOTP();
    const otpHash = hashOTP(otp, "email-verification");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Issue without resetting an active attempt budget (rotates, or refuses while locked or
    // within the SEC-01 resend cooldown)
    const issued = await authRepository.issueVerificationOtp(user.id, {
      otpHash,
      expiresAt,
    });

    // Send email strictly AFTER database commit (Rule #15); only when a code was issued or
    // rotated (nothing while locked or cooling down). The response is the same either way.
    // Best effort, not awaited: the generic response must not depend on SMTP.
    if (shouldEmailIssuedOtp(issued)) {
      sendEmailInBackground("VERIFICATION_OTP", user.id, () =>
        emailService.sendVerificationOTP(user.email, user.name || "CollabDocs User", otp),
      );
    }

    return toAuthMessageDTO(
      "If an unverified account exists with this email, we'll send a new verification code.",
    );
  }

  /**
   * Email Verification Workflow
   */
  async verifyEmail(input: VerifyEmailInput): Promise<AuthMessageDTO> {
    // 1. User exists & 3. Verification exists & 5. OTP not consumed
    const user = await authRepository.findUserWithLatestVerification(
      input.email,
    );

    if (!user) {
      throw new BadRequestError("Invalid or expired verification code");
    }

    // 2. User is unverified
    if (user.isEmailVerified) {
      return toAuthMessageDTO("Email is already verified. You can log in.");
    }

    const verification = user.verifications[0];
    if (!verification) {
      throw new BadRequestError(OTP_UNAVAILABLE_MESSAGES.NOT_FOUND);
    }

    // 4. Atomically reserve one attempt BEFORE checking the code.
    //    Rejects exhausted, expired, or consumed codes; concurrent submissions
    //    can never exceed maxAttempts in total.
    const claim = await authRepository.claimVerificationAttempt(verification.id);
    if (claim.status !== "CLAIMED") {
      throw new BadRequestError(OTP_UNAVAILABLE_MESSAGES[claim.status]);
    }

    // 5. OTP matches (the reserved attempt stays counted when it does not).
    //    SEC-10: keyed HMAC, constant-time comparison.
    if (!otpMatches(input.otp, verification.otpHash, "email-verification")) {
      throw new BadRequestError("Invalid verification code");
    }

    // 6. Atomically consume OTP (only if still this code) + verify user. The stored hash that
    //    was just matched is passed, so a concurrent rotation (new otpHash) makes this fail.
    const success = await authRepository.consumeVerificationAndVerifyUser(
      user.id,
      verification.id,
      verification.otpHash,
    );

    if (!success) {
      throw new BadRequestError(OTP_UNAVAILABLE_MESSAGES.CONSUMED);
    }

    return toAuthMessageDTO("Email verified successfully. You can now log in.");
  }

  /**
   * User Login Workflow
   */
  async login(
    input: LoginInput,
    meta?: { userAgent?: string | null; ipAddress?: string | null },
  ): Promise<LoginResult> {
    const user = await authRepository.findUserByEmail(input.email);
    if (!user) {
      // SEC-06: do the same bcrypt work as a wrong password so timing does not reveal
      // whether the account exists; the response is the same generic 401.
      await comparePasswordForMissingUser(input.password);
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

    const accessToken = signAccessToken({ userId: user.id, tv: user.tokenVersion });
    const refreshToken = signRefreshToken({ userId: user.id });
    const tokenHash = hashToken(refreshToken);

    // Session lifetime is the refresh JWT's own exp (configured JWT_REFRESH_EXPIRES_IN)
    const expiresAt = getTokenExpiresAt(refreshToken);

    await authRepository.createSession({
      userId: user.id,
      tokenHash,
      userAgent: meta?.userAgent,
      ipAddress: meta?.ipAddress,
      expiresAt,
    });

    return toLoginResult(accessToken, refreshToken, user, expiresAt);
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
  ): Promise<RefreshSessionResult> {
    if (!refreshToken) {
      throw new RefreshSessionError("Refresh token is required", false);
    }

    // 1. Verify JWT signature & expiration
    try {
      verifyRefreshToken(refreshToken);
    } catch {
      throw new RefreshSessionError("Invalid or expired refresh token", true);
    }

    // 2. Hash token to lookup session in DB
    const tokenHash = hashToken(refreshToken);
    const session = await authRepository.findSessionByTokenHash(tokenHash);

    if (!session) {
      throw new RefreshSessionError("Invalid refresh token", true);
    }

    if (session.revokedAt !== null) {
      const GRACE_PERIOD_MS = 15 * 1000; // 15 seconds grace window for concurrent/tab requests
      const elapsedSinceRevocation =
        Date.now() - new Date(session.revokedAt).getTime();

      if (elapsedSinceRevocation > GRACE_PERIOD_MS) {
        // Outside grace window: true token replay / theft attempt!
        await authRepository.revokeAllUserSessions(session.userId);
        await disconnectUserSocketsSafely(session.userId, "REFRESH_TOKEN_REUSE");
        throw new RefreshSessionError(
          "Security alert: Refresh token reuse detected. All sessions have been terminated. Please log in again.",
          true,
        );
      }

      // Inside grace window: this token was just rotated moments ago by a concurrent request.
      // Reject this specific request without destroying the user's entire account sessions,
      // and without clearing the cookie the winning request just rotated.
      throw new RefreshSessionError(
        "Session was already refreshed from another request. Please continue using the active session.",
        false,
      );
    }

    // 4. Expiration check
    if (new Date() >= session.expiresAt) {
      throw new RefreshSessionError("Session has expired. Please log in again.", true);
    }

    // 5. User existence check
    if (!session.user || !session.user.isEmailVerified) {
      throw new RefreshSessionError("User not found or unverified", true);
    }

    // 6. Generate new rotated tokens
    const newAccessToken = signAccessToken({
      userId: session.userId,
      tv: session.user.tokenVersion,
    });
    const newRefreshToken = signRefreshToken({ userId: session.userId });
    const newTokenHash = hashToken(newRefreshToken);
    const newExpiresAt = getTokenExpiresAt(newRefreshToken);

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
      // Another concurrent request already claimed/rotated this token; its response
      // carries the rotated cookie, so this one must not clear it.
      throw new RefreshSessionError(
        "Session was already refreshed concurrently. Please retry with the latest token.",
        false,
      );
    }

    return toRefreshSessionResult(newAccessToken, newRefreshToken, newExpiresAt);
  }

  /**
   * User Logout Workflow
   * Revokes the current session in the database if a refresh token is provided.
   * Idempotent: always succeeds even if the token is missing or already revoked.
   */
  async logout(refreshToken?: string): Promise<AuthMessageDTO> {
    if (!refreshToken) {
      return toAuthMessageDTO("Logged out successfully");
    }

    const tokenHash = hashToken(refreshToken);
    await authRepository.revokeSessionByTokenHash(tokenHash);

    return toAuthMessageDTO("Logged out successfully");
  }

  /**
   * Forgot Password Workflow
   * 1. Looks up user by email.
   * 2. If user doesn't exist: returns generic success message (anti-enumeration).
   * 3. If user exists:
   *    - Generates a 6-digit OTP and hashes it (HMAC-SHA-256, SEC-10).
   *    - Sets a 10-minute expiry.
   *    - Atomically invalidates old reset OTPs and saves the new one.
   *    - Sends the password reset email post-commit.
   * 4. Returns the exact same generic message.
   */
  async forgotPassword(input: ForgotPasswordInput): Promise<AuthMessageDTO> {
    const user = await authRepository.findUserByEmail(input.email);

    const genericResponse = toAuthMessageDTO(
      "If an account exists with this email, we have sent password reset instructions.",
    );

    // If user does not exist, return generic message without sending email
    if (!user) {
      return genericResponse;
    }

    const otp = generateOTP();
    const otpHash = hashOTP(otp, "password-reset");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // 1. Issue without resetting an active attempt budget (rotates, or refuses while locked or
    //    within the SEC-01 resend cooldown)
    const issued = await authRepository.issuePasswordResetOtp(user.id, {
      otpHash,
      expiresAt,
    });

    // 2. Send email strictly AFTER database transaction commits (Rule #15); only when a code
    //    was issued or rotated (nothing while locked or cooling down).
    //    Best effort, not awaited: registered and unknown emails get the same response, same speed.
    if (shouldEmailIssuedOtp(issued)) {
      sendEmailInBackground("PASSWORD_RESET_OTP", user.id, () =>
        emailService.sendPasswordResetOTP(user.email, user.name || "CollabDocs User", otp),
      );
    }

    return genericResponse;
  }

  /**
   * Reset Password Workflow
   */
  async resetPassword(input: ResetPasswordInput): Promise<AuthMessageDTO> {
    // 1. Find user along with their latest active reset record
    const user = await authRepository.findUserWithLatestPasswordReset(
      input.email,
    );

    if (!user) {
      throw new BadRequestError("Invalid or expired verification code");
    }

    const resetRecord = user.passwordResets[0];
    if (!resetRecord) {
      throw new BadRequestError(OTP_UNAVAILABLE_MESSAGES.NOT_FOUND);
    }

    // 2. Atomically reserve one attempt BEFORE checking the code.
    //    Rejects exhausted, expired, or consumed codes; concurrent submissions
    //    can never exceed maxAttempts in total.
    const claim = await authRepository.claimPasswordResetAttempt(resetRecord.id);
    if (claim.status !== "CLAIMED") {
      throw new BadRequestError(OTP_UNAVAILABLE_MESSAGES[claim.status]);
    }

    // 3. Verify OTP hash (the reserved attempt stays counted when it does not match).
    //    SEC-10: keyed HMAC, constant-time comparison.
    if (!otpMatches(input.otp, resetRecord.otpHash, "password-reset")) {
      throw new BadRequestError("Invalid verification code");
    }

    // 4. Hash the new password
    const newPasswordHash = await hashPassword(input.newPassword);

    // 5. Atomically consume OTP (only if still this code) + update password + revoke all sessions.
    //    The stored hash that was just matched is passed, so a concurrent rotation makes this fail.
    const success = await authRepository.completePasswordReset(
      user.id,
      resetRecord.id,
      resetRecord.otpHash,
      newPasswordHash,
    );

    if (!success) {
      throw new BadRequestError(OTP_UNAVAILABLE_MESSAGES.CONSUMED);
    }

    // 6. Post-commit: cut every open socket of this user (best effort)
    await disconnectUserSocketsSafely(user.id, "PASSWORD_RESET");

    return toAuthMessageDTO(
      "Password reset successfully. Please log in again.",
    );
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
  async changePassword(
    userId: string,
    input: ChangePasswordInput,
  ): Promise<AuthMessageDTO> {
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

    // 5. Atomically update password, revoke all sessions, invalidate access tokens
    await authRepository.updatePasswordAndRevokeSessions(
      userId,
      newPasswordHash,
    );

    // 6. Post-commit: cut every open socket of this user (best effort)
    await disconnectUserSocketsSafely(userId, "PASSWORD_CHANGED");

    return toAuthMessageDTO(
      "Password changed successfully. Please log in again with your new password.",
    );
  }
}

export const authService = new AuthService();

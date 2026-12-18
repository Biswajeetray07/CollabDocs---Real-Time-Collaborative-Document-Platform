import { Router } from "express";
import { validate } from "../../middleware/validate.middleware.js";
import { authenticate } from "../../middleware/authenticate.js";
import { registerSchema, resendVerificationSchema, verifyEmailSchema, loginSchema, forgotPasswordSchema, resetPasswordSchema,
  changePasswordSchema,
} from "./auth.validator.js";
import { authController } from "./auth.controller.js";
import {
  registerIpLimit,
  resendVerificationIpLimit,
  resendVerificationTokenLimit,
  verifyIpLimit,
  verifyTokenLimit,
  loginIpLimit,
  loginEmailLimit,
  forgotPasswordIpLimit,
  forgotPasswordEmailLimit,
  resetPasswordIpLimit,
  resetPasswordEmailLimit,
  changePasswordUserLimit,
} from "./auth.rate-limits.js";

const router = Router();

// SEC-01: per-address limits run before validation; per-address+email (or +token) limits run
// after it (they key on the validated value). See auth.rate-limits.ts.

// Registration: starts a pending sign-up, emails a code, returns the registration token.
// No account exists until the code is verified.
router.post("/register", registerIpLimit, validate(registerSchema), authController.register);

// Resend code: emails a new code for the pending sign-up behind the registration token
router.post(
  "/resend-verification",
  resendVerificationIpLimit,
  validate(resendVerificationSchema),
  resendVerificationTokenLimit,
  authController.resendVerification,
);

// Verify code: creates the verified account and signs the user in (refresh cookie + access token)
router.post("/verify", verifyIpLimit, validate(verifyEmailSchema), verifyTokenLimit, authController.verifyEmail);

// Login: authenticates user, sets HttpOnly refresh cookie, returns access token in JSON
router.post("/login", loginIpLimit, validate(loginSchema), loginEmailLimit, authController.login);

// Refresh: rotates refresh token (concurrency-safe), returns new access token
router.post("/refresh", authController.refresh);

// Logout: revokes current session and clears refresh token cookie
router.post("/logout", authController.logout);

// Forgot Password: sends OTP to email if account exists
router.post(
  "/forgot-password",
  forgotPasswordIpLimit,
  validate(forgotPasswordSchema),
  forgotPasswordEmailLimit,
  authController.forgotPassword,
);

// Reset Password: verifies OTP, updates password, and revokes all sessions
router.post(
  "/reset-password",
  resetPasswordIpLimit,
  validate(resetPasswordSchema),
  resetPasswordEmailLimit,
  authController.resetPassword,
);

// Change Password: authenticated user updates password and revokes all active sessions
router.patch(
  "/change-password",
  authenticate,
  changePasswordUserLimit,
  validate(changePasswordSchema),
  authController.changePassword,
);

export const authRouter = router;
export default router;

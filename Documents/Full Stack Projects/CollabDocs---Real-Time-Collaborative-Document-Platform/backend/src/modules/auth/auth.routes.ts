import { Router } from "express";
import { validate } from "../../middleware/validate.middleware.js";
import { authenticate } from "../../middleware/authenticate.js";
import {
  registerSchema,
  resendVerificationSchema,
  verifyEmailSchema,
  loginSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
} from "./auth.validator.js";
import { authController } from "./auth.controller.js";

const router = Router();

// Registration: creates new user or prompts unverified user to verify
router.post("/register", validate(registerSchema), authController.register);

// Resend OTP: requests a new verification OTP for an existing unverified account
router.post("/resend-verification",validate(resendVerificationSchema),authController.resendVerification);

// Verify OTP: requests a new verification OTP for an existing unverified account
router.post("/verify", validate(verifyEmailSchema), authController.verifyEmail);

// Login: authenticates user, sets HttpOnly refresh cookie, returns access token in JSON
router.post("/login", validate(loginSchema), authController.login);

// Refresh: rotates refresh token (concurrency-safe), returns new access token
router.post("/refresh", authController.refresh);

// Logout: revokes current session and clears refresh token cookie
router.post("/logout", authController.logout);

// Forgot Password: sends OTP to email if account exists
router.post("/forgot-password", validate(forgotPasswordSchema), authController.forgotPassword);

// Reset Password: verifies OTP, updates password, and revokes all sessions
router.post("/reset-password", validate(resetPasswordSchema), authController.resetPassword);

// Change Password: authenticated user updates password and revokes all active sessions
router.patch("/change-password", authenticate, validate(changePasswordSchema), authController.changePassword);

export const authRouter = router;
export default router;

import type { Request, Response, NextFunction, CookieOptions } from "express";
import { authService, RefreshSessionError } from "./auth.service.js";
import { sendSuccess } from "../../lib/response.js";
import { env } from "../../config/env.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import { toLoginResponseDTO, toRefreshTokenResponseDTO, type RegisterResponseDTO, type ResendVerificationResponseDTO, type LoginResponseDTO, type LoginResult, type RefreshTokenResponseDTO, type AuthMessageDTO} from "./auth.dto.js";

/**
 * Refresh cookie options. maxAge is derived from the refresh JWT's own expiry
 * (which also equals Session.expiresAt), so cookie, token and session expire together.
 */
function refreshCookieOptions(expiresAt: Date): CookieOptions {
  return {
    httpOnly: true,
    secure: env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/api/auth",
    maxAge: Math.max(0, expiresAt.getTime() - Date.now()),
  };
}

/**
 * Completes a sign-in (login, verify): the refresh token goes ONLY into the HttpOnly cookie;
 * the JSON body carries the access token and user.
 */
function sendSignedIn(res: Response, result: LoginResult): void {
  res.cookie(
    "refreshToken",
    result.refreshToken,
    refreshCookieOptions(result.refreshTokenExpiresAt),
  );

  sendSuccess<LoginResponseDTO>(
    res,
    toLoginResponseDTO(result.accessToken, result.user),
    200,
  );
}

export class AuthController {
  /**
   * POST /api/auth/register
   * Starts a pending sign-up and emails a code; returns the registration token (201).
   */
  register = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await authService.register(req.body);
      sendSuccess<RegisterResponseDTO>(res, result, 201);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/auth/resend-verification
   * Emails a new code for the pending sign-up behind the registration token.
   */
  resendVerification = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await authService.resendVerification(req.body);
      sendSuccess<ResendVerificationResponseDTO>(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/auth/verify
   * Checks the sign-up code, creates the verified account and signs the user in.
   */
  verifyEmail = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await authService.verifyEmail(req.body, {
        userAgent: req.headers["user-agent"],
        ipAddress: req.ip,
      });
      sendSignedIn(res, result);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/auth/login
   * Authenticates user, sets HttpOnly refresh token cookie, returns access token in JSON.
   */
  login = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await authService.login(req.body, {
        userAgent: req.headers["user-agent"],
        ipAddress: req.ip,
      });
      sendSignedIn(res, result);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/auth/refresh
   * Rotates refresh token and returns a new access token.
   */
  refresh = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const refreshToken = req.cookies?.refreshToken;
      if (!refreshToken) {
        throw new UnauthorizedError("Refresh token is required");
      }

      const result = await authService.refreshSession(refreshToken, {
        userAgent: req.headers["user-agent"],
        ipAddress: req.ip,
      });

      // 1. Set newly rotated Refresh Token in HttpOnly cookie
      res.cookie(
        "refreshToken",
        result.refreshToken,
        refreshCookieOptions(result.refreshTokenExpiresAt),
      );

      // 2. Return new Access Token in JSON body
      sendSuccess<RefreshTokenResponseDTO>(
        res,
        toRefreshTokenResponseDTO(result.accessToken),
        200,
      );
    } catch (error) {
      // Clear only a cookie that can never succeed again. Concurrency losers, a missing
      // cookie, and infrastructure errors (503/500) keep it: clearing could delete the
      // cookie a concurrent winning request just rotated.
      if (error instanceof RefreshSessionError && error.invalidatesCookie) {
        res.clearCookie("refreshToken", { path: "/api/auth" });
      }
      next(error);
    }
  };

  /**
   * POST /api/auth/logout
   * Revokes the current session and clears the refresh token cookie.
   */
  logout = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const refreshToken = req.cookies?.refreshToken;
      const result = await authService.logout(refreshToken);

      // Always clear the cookie
      res.clearCookie("refreshToken", {
        path: "/api/auth",
        httpOnly: true,
        secure: env.NODE_ENV === "production",
        sameSite: "lax",
      });

      sendSuccess<AuthMessageDTO>(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/auth/forgot-password
   * Sends a password reset OTP if the email exists.
   */
  forgotPassword = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await authService.forgotPassword(req.body);
      sendSuccess<AuthMessageDTO>(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/auth/reset-password
   * Verifies the OTP, updates the user's password, and revokes all active sessions.
   */
  resetPassword = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await authService.resetPassword(req.body);
      sendSuccess<AuthMessageDTO>(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/auth/change-password
   * Changes authenticated user's password and revokes all active sessions.
   */
  changePassword = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const result = await authService.changePassword(req.user.id, req.body);
      sendSuccess<AuthMessageDTO>(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const authController = new AuthController();

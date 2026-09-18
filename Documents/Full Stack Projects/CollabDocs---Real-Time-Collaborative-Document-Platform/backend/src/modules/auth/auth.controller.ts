import type { Request, Response, NextFunction } from "express";
import { authService } from "./auth.service.js";
import { sendSuccess } from "../../lib/response.js";
import { env } from "../../config/env.js";
import { UnauthorizedError } from "../../errors/app.error.js";

export class AuthController {
  /**
   * POST /api/auth/register
   * Handles user registration.
   */
  register = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await authService.register(req.body);
      const statusCode = result.status === "USER_CREATED" ? 201 : 200;
      sendSuccess(res, result, statusCode);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/auth/resend-verification
   * Requests a fresh OTP for an unverified account.
   */
  resendVerification = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await authService.resendVerification(req.body);
      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/auth/verify
   * Verifies an OTP sent to the user's email.
   */
  verifyEmail = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const result = await authService.verifyEmail(req.body);
      sendSuccess(res, result, 200);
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

      // 1. Set the Refresh Token in an HttpOnly cookie
      res.cookie("refreshToken", result.refreshToken, {
        httpOnly: true,
        secure: env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/api/auth",
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      });

      // 2. Return ONLY accessToken and user data in the JSON response
      sendSuccess(
        res,
        {
          accessToken: result.accessToken,
          user: result.user,
        },
        200,
      );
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
      res.cookie("refreshToken", result.refreshToken, {
        httpOnly: true,
        secure: env.NODE_ENV === "production",
        sameSite: "lax",
        path: "/api/auth",
        maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
      });

      // 2. Return new Access Token in JSON body
      sendSuccess(res, { accessToken: result.accessToken }, 200);
    } catch (error) {
      // Clear compromised/invalid cookie on failure
      res.clearCookie("refreshToken", { path: "/api/auth" });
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

      sendSuccess(res, result, 200);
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
      sendSuccess(res, result, 200);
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
      sendSuccess(res, result, 200);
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
      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const authController = new AuthController();

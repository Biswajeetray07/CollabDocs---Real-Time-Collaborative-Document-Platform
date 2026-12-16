import type { Request, Response, NextFunction } from "express";
import { userService } from "./user.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";

export class UserController {
  /**
   * GET /api/users/me
   * Returns the profile of the currently authenticated user.
   */
  me = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const userDto = await userService.getCurrentUser(req.user);
      sendSuccess(res, userDto, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/users/me
   * Updates the current user's profile (name only) and returns it.
   */
  updateMe = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const userDto = await userService.updateProfile(req.user.id, req.body);
      sendSuccess(res, userDto, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const userController = new UserController();

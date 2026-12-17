import type { Request, Response, NextFunction } from "express";
import { activityService } from "./activity.service.js";
import { listActivityQuerySchema, type ListActivityQueryInput } from "./activity.validator.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";

export class ActivityController {
  /**
   * GET /api/workspaces/:workspaceId/activity
   * The workspace's activity feed, newest first, cursor-paginated.
   */
  list = async (
    req: Request<{ workspaceId: string }>,
    res: Response<unknown, { query?: ListActivityQueryInput }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const query = res.locals.query ?? listActivityQuerySchema.parse(req.query ?? {});
      const page = await activityService.listActivity(req.params.workspaceId, req.user.id, query);
      sendSuccess(res, page, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const activityController = new ActivityController();

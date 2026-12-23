import type { Request, NextFunction } from "express";
import type { ValidatedResponse } from "../../middleware/validate.middleware.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import { resumeService } from "./resume.service.js";
import type { ResumeParamsInput, UpdateResumeInput } from "./resume.validator.js";

/** Answers with what the action returns. */
function handler<Body = undefined>(
  action: (params: ResumeParamsInput, userId: string, body: Body) => Promise<unknown>,
) {
  return async (
    req: Request,
    res: ValidatedResponse<{ params: ResumeParamsInput; body: Body }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }
      sendSuccess(res, await action(res.locals.params, req.user.id, res.locals.body));
    } catch (error) {
      next(error);
    }
  };
}

export const resumeController = {
  getDetails: handler(({ workspaceId, documentId }, userId) =>
    resumeService.getDetails(workspaceId, documentId, userId),
  ),
  updateDetails: handler<UpdateResumeInput>(({ workspaceId, documentId }, userId, body) =>
    resumeService.updateDetails(workspaceId, documentId, userId, body),
  ),
};

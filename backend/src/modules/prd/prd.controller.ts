import type { Request, NextFunction } from "express";
import type { ValidatedResponse } from "../../middleware/validate.middleware.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type { PrdDetailsDTO } from "./prd.dto.js";
import { prdService } from "./prd.service.js";
import type { PrdParamsInput, UpdatePrdInput } from "./prd.validator.js";

type PrdResponse = ValidatedResponse<{ params: PrdParamsInput; body: UpdatePrdInput }>;

/** Every endpoint answers 200 with the PRD's details as they are now. */
function handler(
  action: (params: PrdParamsInput, userId: string, body: UpdatePrdInput) => Promise<PrdDetailsDTO>,
) {
  return async (req: Request, res: PrdResponse, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }
      sendSuccess(res, await action(res.locals.params, req.user.id, res.locals.body), 200);
    } catch (error) {
      next(error);
    }
  };
}

export const prdController = {
  getDetails: handler(({ workspaceId, documentId }, userId) =>
    prdService.getDetails(workspaceId, documentId, userId),
  ),
  updateDetails: handler(({ workspaceId, documentId }, userId, body) =>
    prdService.updateDetails(workspaceId, documentId, userId, body),
  ),
  requestReview: handler(({ workspaceId, documentId }, userId) =>
    prdService.requestReview(workspaceId, documentId, userId),
  ),
  withdrawReview: handler(({ workspaceId, documentId }, userId) =>
    prdService.withdrawReview(workspaceId, documentId, userId),
  ),
  approve: handler(({ workspaceId, documentId }, userId) =>
    prdService.approve(workspaceId, documentId, userId),
  ),
  removeApproval: handler(({ workspaceId, documentId }, userId) =>
    prdService.removeApproval(workspaceId, documentId, userId),
  ),
};

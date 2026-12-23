import type { Request, NextFunction } from "express";
import type { ValidatedResponse } from "../../middleware/validate.middleware.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import { paperService } from "./paper.service.js";
import type {
  AddSourcesInput,
  FindSourceInput,
  LookUpDoiInput,
  PaperParamsInput,
  PaperSourceInput,
  SearchSourcesInput,
  SourceParamsInput,
  UpdatePaperInput,
} from "./paper.validator.js";

/** Answers with what the action returns. */
function handler<Params, Body = undefined>(
  action: (params: Params, userId: string, body: Body) => Promise<unknown>,
  status = 200,
) {
  return async (
    req: Request,
    res: ValidatedResponse<{ params: Params; body: Body }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }
      sendSuccess(res, await action(res.locals.params, req.user.id, res.locals.body), status);
    } catch (error) {
      next(error);
    }
  };
}

export const paperController = {
  getDetails: handler<PaperParamsInput>(({ workspaceId, documentId }, userId) =>
    paperService.getDetails(workspaceId, documentId, userId),
  ),
  updateDetails: handler<PaperParamsInput, UpdatePaperInput>(
    ({ workspaceId, documentId }, userId, body) =>
      paperService.updateDetails(workspaceId, documentId, userId, body),
  ),
  lookUpDoi: handler<PaperParamsInput, LookUpDoiInput>(
    ({ workspaceId, documentId }, userId, { doi }) =>
      paperService.lookUpDoi(workspaceId, documentId, userId, doi),
  ),
  addSource: handler<PaperParamsInput, PaperSourceInput>(
    ({ workspaceId, documentId }, userId, body) =>
      paperService.addSource(workspaceId, documentId, userId, body),
    201,
  ),
  addSources: handler<PaperParamsInput, AddSourcesInput>(
    ({ workspaceId, documentId }, userId, { sources }) =>
      paperService.addSources(workspaceId, documentId, userId, sources),
  ),
  findSource: handler<PaperParamsInput, FindSourceInput>(
    ({ workspaceId, documentId }, userId, body) =>
      paperService.findSource(workspaceId, documentId, userId, body),
  ),
  searchSources: handler<PaperParamsInput, SearchSourcesInput>(
    ({ workspaceId, documentId }, userId, { words }) =>
      paperService.searchSources(workspaceId, documentId, userId, words),
  ),
  updateSource: handler<SourceParamsInput, PaperSourceInput>(
    ({ workspaceId, documentId, sourceId }, userId, body) =>
      paperService.updateSource(workspaceId, documentId, userId, sourceId, body),
  ),
  deleteSource: handler<SourceParamsInput>(({ workspaceId, documentId, sourceId }, userId) =>
    paperService.deleteSource(workspaceId, documentId, userId, sourceId),
  ),
};

import type { Request, Response, NextFunction } from "express";
import { searchService } from "./search.service.js";
import { searchQuerySchema, type SearchQueryInput } from "./search.validator.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";

type SearchResponse = Response<unknown, { query?: SearchQueryInput }>;

export class SearchController {
  /**
   * GET /api/search?q=
   * Searches documents and folders across all of the current user's workspaces.
   */
  searchAll = async (req: Request, res: SearchResponse, next: NextFunction): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const query = res.locals.query ?? searchQuerySchema.parse(req.query ?? {});
      const result = await searchService.searchAll(req.user.id, query);
      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces/:workspaceId/search?q=
   * Searches documents and folders in one workspace.
   */
  searchWorkspace = async (
    req: Request<{ workspaceId: string }>,
    res: SearchResponse,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const query = res.locals.query ?? searchQuerySchema.parse(req.query ?? {});
      const result = await searchService.searchWorkspace(req.params.workspaceId, req.user.id, query);
      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const searchController = new SearchController();

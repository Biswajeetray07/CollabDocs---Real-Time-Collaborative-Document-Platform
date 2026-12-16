import type { Request, Response, NextFunction } from "express";
import { recentDocumentService } from "./recent-document.service.js";
import {
  listRecentDocumentsQuerySchema,
  type ListRecentDocumentsQueryInput,
} from "./recent-document.validator.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";

export class RecentDocumentController {
  /**
   * GET /api/documents/recent
   * Documents the current user opened most recently, newest first.
   */
  list = async (
    req: Request,
    res: Response<unknown, { query?: ListRecentDocumentsQueryInput }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const query = res.locals.query ?? listRecentDocumentsQuerySchema.parse(req.query ?? {});
      const documents = await recentDocumentService.listRecent(req.user.id, query.limit);
      sendSuccess(res, documents, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const recentDocumentController = new RecentDocumentController();

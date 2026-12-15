import type { Request, Response, NextFunction } from "express";
import { documentContentService } from "./document-content.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type { UpdateDocumentContentInput } from "./document-content.validator.js";

export class DocumentContentController {
  /**
   * GET /api/documents/:documentId/content
   * Retrieves current content and revision of a document.
   */
  getContent = async (
    req: Request<{ documentId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { documentId } = req.params;
      const content = await documentContentService.getContent(
        documentId,
        req.user.id,
      );

      sendSuccess(res, content, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PUT /api/documents/:documentId/content
   * Updates document content using Optimistic Concurrency Control (OCC).
   */
  updateContent = async (
    req: Request<{ documentId: string }, unknown, UpdateDocumentContentInput>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { documentId } = req.params;
      const updated = await documentContentService.updateContent(
        documentId,
        req.user.id,
        req.body,
      );

      sendSuccess(res, updated, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const documentContentController = new DocumentContentController();

import type { Request, Response, NextFunction } from "express";
import { documentAccessService } from "./document-access.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type { SetDocumentAccessInput } from "./document-access.validator.js";

export class DocumentAccessController {
  /**
   * GET /api/workspaces/:workspaceId/documents/:documentId/access
   * Retrieves access information for all workspace members on a specific document.
   */
  getAccess = async (
    req: Request<{ workspaceId: string; documentId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, documentId } = req.params;
      const accessList = await documentAccessService.getDocumentAccess(
        workspaceId,
        req.user.id,
        documentId,
      );

      sendSuccess(res, accessList, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces/:workspaceId/documents/:documentId/access/me
   * The authenticated user's own permission on the document and what it allows.
   */
  getMyAccess = async (
    req: Request<{ workspaceId: string; documentId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, documentId } = req.params;
      const access = await documentAccessService.getMyDocumentAccess(
        workspaceId,
        documentId,
        req.user.id,
      );

      sendSuccess(res, access, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/workspaces/:workspaceId/documents/:documentId/access/:userId
   * Idempotently sets or updates a user's document-level access override.
   * API-07: 201 when a new override was created; 200 when an existing override was updated
   * or already had the requested role. The response body is the access DTO in all cases.
   */
  setAccess = async (
    req: Request<
      { workspaceId: string; documentId: string; userId: string },
      unknown,
      SetDocumentAccessInput
    >,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, documentId, userId } = req.params;
      const result = await documentAccessService.setDocumentAccessWithOutcome(
        workspaceId,
        req.user.id,
        documentId,
        userId,
        req.body,
      );

      sendSuccess(res, result.access, result.created ? 201 : 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /api/workspaces/:workspaceId/documents/:documentId/access/:userId
   * Removes an explicit document-level access override.
   */
  removeAccess = async (
    req: Request<{ workspaceId: string; documentId: string; userId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, documentId, userId } = req.params;
      const result = await documentAccessService.removeDocumentAccess(
        workspaceId,
        req.user.id,
        documentId,
        userId,
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const documentAccessController = new DocumentAccessController();

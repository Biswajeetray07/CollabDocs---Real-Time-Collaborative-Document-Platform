import type { Request, Response, NextFunction } from "express";
import { documentService } from "./document.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type {
  CreateDocumentInput,
  UpdateDocumentInput,
  MoveDocumentInput,
  ListSharedWithMeQueryInput,
  ListDocumentsQueryInput,
} from "./document.validator.js";
import { listSharedWithMeQuerySchema, listDocumentsQuerySchema } from "./document.validator.js";

export class DocumentController {
  /**
   * POST /api/workspaces/:workspaceId/documents
   * Creates a new document (root-level or in a folder).
   */
  create = async (
    req: Request<{ workspaceId: string }, unknown, CreateDocumentInput>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      const document = await documentService.createDocument(
        workspaceId,
        req.user.id,
        req.body,
      );

      sendSuccess(res, document, 201);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces/:workspaceId/documents
   * Lists documents belonging to a workspace, with optional folderId filtering.
   * - ?folderId=<UUID> lists documents in that folder.
   * - ?folderId=root lists documents directly in the workspace root.
   * - Omitting folderId lists all documents across the workspace.
   */
  list = async (
    req: Request<{ workspaceId: string }>,
    res: Response<unknown, { query?: ListDocumentsQueryInput }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      // API-02: validated by validateQuery(listDocumentsQuerySchema) on the route
      const { folderId } =
        res.locals.query ?? listDocumentsQuerySchema.parse(req.query ?? {});

      const documents = await documentService.listDocuments(
        workspaceId,
        req.user.id,
        folderId === "root" ? null : folderId,
      );

      sendSuccess(res, documents, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces/:workspaceId/documents/:documentId
   * Retrieves a single document by ID.
   */
  getById = async (
    req: Request<{ workspaceId: string; documentId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, documentId } = req.params;
      const document = await documentService.getDocument(
        workspaceId,
        req.user.id,
        documentId,
      );

      sendSuccess(res, document, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/workspaces/:workspaceId/documents/:documentId
   * Renames a document.
   */
  rename = async (
    req: Request<
      { workspaceId: string; documentId: string },
      unknown,
      UpdateDocumentInput
    >,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, documentId } = req.params;
      const updated = await documentService.renameDocument(
        workspaceId,
        req.user.id,
        documentId,
        req.body,
      );

      sendSuccess(res, updated, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/workspaces/:workspaceId/documents/:documentId/move
   * Moves a document to another folder or to workspace root.
   */
  move = async (
    req: Request<
      { workspaceId: string; documentId: string },
      unknown,
      MoveDocumentInput
    >,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, documentId } = req.params;
      const updated = await documentService.moveDocument(
        workspaceId,
        req.user.id,
        documentId,
        req.body,
      );

      sendSuccess(res, updated, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /api/workspaces/:workspaceId/documents/:documentId
   * Deletes a document.
   */
  delete = async (
    req: Request<{ workspaceId: string; documentId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, documentId } = req.params;
      const result = await documentService.deleteDocument(
        workspaceId,
        req.user.id,
        documentId,
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/documents/shared-with-me
   * Lists documents directly shared with the authenticated user.
   */
  getSharedWithMe = async (
    req: Request,
    res: Response<unknown, { query?: ListSharedWithMeQueryInput }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const query =
        res.locals.query ?? listSharedWithMeQuerySchema.parse(req.query ?? {});

      const result = await documentService.getSharedWithMe(req.user.id, query);

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const documentController = new DocumentController();

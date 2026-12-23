import type { Request, NextFunction } from "express";
import type { ValidatedResponse } from "../../middleware/validate.middleware.js";
import { documentVersionService } from "./document-version.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type {
  CreateVersionInput,
  RestoreVersionInput,
  ListVersionsQueryInput,
  DocumentIdParamInput,
  VersionNumberParamInput,
} from "./document-version.validator.js";

export class DocumentVersionController {
  /**
   * POST /api/documents/:documentId/versions
   * Creates an explicit historical version checkpoint.
   * Returns HTTP 201 Created for new snapshots, or HTTP 200 OK if content is unchanged.
   */
  createVersion = async (
    req: Request,
    res: ValidatedResponse<{
      params: DocumentIdParamInput;
      body: CreateVersionInput;
    }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { documentId } = res.locals.params;
      const result = await documentVersionService.createVersion(
        documentId,
        req.user.id,
        res.locals.body,
      );

      sendSuccess(res, result.version, result.isDuplicate ? 200 : 201);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/documents/:documentId/versions
   * Lists lightweight version history metadata summaries for a document.
   */
  listVersions = async (
    req: Request,
    res: ValidatedResponse<{
      params: DocumentIdParamInput;
      query: ListVersionsQueryInput;
    }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { documentId } = res.locals.params;
      const { limit, offset } = res.locals.query;

      const versions = await documentVersionService.listVersions(
        documentId,
        req.user.id,
        { limit, offset },
      );

      sendSuccess(res, versions, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/documents/:documentId/versions/:versionNumber
   * Retrieves a specific historical version snapshot including point-in-time content.
   */
  getVersion = async (
    req: Request,
    res: ValidatedResponse<{
      params: VersionNumberParamInput;
    }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { documentId, versionNumber } = res.locals.params;
      const version = await documentVersionService.getVersionByNumber(
        documentId,
        versionNumber,
        req.user.id,
      );

      sendSuccess(res, version, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/documents/:documentId/versions/:versionNumber/restore
   * Restores a historical version into active document content with strict OCC.
   */
  restoreVersion = async (
    req: Request,
    res: ValidatedResponse<{
      params: VersionNumberParamInput;
      body: RestoreVersionInput;
    }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { documentId, versionNumber } = res.locals.params;
      const result = await documentVersionService.restoreVersion(
        documentId,
        versionNumber,
        req.user.id,
        res.locals.body,
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /api/documents/:documentId/versions/:versionNumber
   * Permanently deletes one version (workspace owners and admins only).
   * Returns HTTP 200 with the number, kind and name of the deleted version.
   */
  deleteVersion = async (
    req: Request,
    res: ValidatedResponse<{ params: VersionNumberParamInput }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { documentId, versionNumber } = res.locals.params;
      const deleted = await documentVersionService.deleteVersion(
        documentId,
        versionNumber,
        req.user.id,
      );

      sendSuccess(res, deleted, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const documentVersionController = new DocumentVersionController();

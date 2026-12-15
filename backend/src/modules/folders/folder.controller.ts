import type { Request, Response, NextFunction } from "express";
import { folderService } from "./folder.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import {
  listFoldersQuerySchema,
  type ListFoldersQueryInput,
} from "./folder.validator.js";

export class FolderController {
  /**
   * POST /api/workspaces/:workspaceId/folders
   * Creates a new folder (top-level or nested).
   */
  create = async (
    req: Request<{ workspaceId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      const folder = await folderService.createFolder(
        workspaceId,
        req.user.id,
        req.body,
      );

      sendSuccess(res, folder, 201);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces/:workspaceId/folders
   * Lists folders belonging to a workspace, with optional parentFolderId filtering.
   * - ?parentFolderId=<UUID> lists the direct children of that folder.
   * - ?parentFolderId=root lists root-level folders only.
   * - Omitting parentFolderId lists all folders across the workspace.
   */
  list = async (
    req: Request<{ workspaceId: string }>,
    res: Response<unknown, { query?: ListFoldersQueryInput }>,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      // API-02: validated by validateQuery(listFoldersQuerySchema) on the route
      const { parentFolderId } =
        res.locals.query ?? listFoldersQuerySchema.parse(req.query ?? {});

      const folders = await folderService.listFolders(
        workspaceId,
        req.user.id,
        parentFolderId === "root" ? null : parentFolderId,
      );

      sendSuccess(res, folders, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces/:workspaceId/folders/:folderId
   * Retrieves a single folder by ID.
   */
  getById = async (
    req: Request<{ workspaceId: string; folderId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, folderId } = req.params;
      const folder = await folderService.getFolder(
        workspaceId,
        req.user.id,
        folderId,
      );

      sendSuccess(res, folder, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/workspaces/:workspaceId/folders/:folderId
   * Renames a folder.
   */
  rename = async (
    req: Request<{ workspaceId: string; folderId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, folderId } = req.params;
      const updated = await folderService.renameFolder(
        workspaceId,
        req.user.id,
        folderId,
        req.body,
      );

      sendSuccess(res, updated, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/workspaces/:workspaceId/folders/:folderId/move
   * Moves a folder to another parent folder or to the workspace root.
   */
  move = async (
    req: Request<{ workspaceId: string; folderId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, folderId } = req.params;
      const updated = await folderService.moveFolder(
        workspaceId,
        req.user.id,
        folderId,
        req.body,
      );

      sendSuccess(res, updated, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /api/workspaces/:workspaceId/folders/:folderId
   * Deletes a folder and all its descendant subfolders.
   */
  delete = async (
    req: Request<{ workspaceId: string; folderId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, folderId } = req.params;
      const result = await folderService.deleteFolder(
        workspaceId,
        req.user.id,
        folderId,
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const folderController = new FolderController();

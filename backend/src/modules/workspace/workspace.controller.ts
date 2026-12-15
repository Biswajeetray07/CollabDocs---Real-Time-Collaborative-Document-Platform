import type { Request, Response, NextFunction } from "express";
import { workspaceService } from "./workspace.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";

export class WorkspaceController {
  /**
   * POST /api/workspaces
   * Creates a new workspace with the authenticated user as OWNER.
   */
  create = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const workspace = await workspaceService.createWorkspace(
        req.user.id,
        req.body,
      );

      sendSuccess(res, workspace, 201);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces
   * Returns all workspaces the authenticated user belongs to.
   */
  list = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const workspaces = await workspaceService.getUserWorkspaces(req.user.id);
      sendSuccess(res, workspaces, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces/:id
   * Returns details for a specific workspace.
   */
  getById = async (
    req: Request<{ id: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { id } = req.params;
      const workspace = await workspaceService.getWorkspaceById(
        id,
        req.user.id,
      );

      sendSuccess(res, workspace, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/workspaces/:id
   * Renames/updates a workspace (restricted to OWNER or ADMIN).
   */
  update = async (
    req: Request<{ id: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { id } = req.params;
      const workspace = await workspaceService.updateWorkspace(
        id,
        req.user.id,
        req.body,
      );

      sendSuccess(res, workspace, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /api/workspaces/:id
   * Deletes a workspace (restricted strictly to OWNER).
   */
  delete = async (
    req: Request<{ id: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { id } = req.params;
      const result = await workspaceService.deleteWorkspace(
        id,
        req.user.id,
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const workspaceController = new WorkspaceController();

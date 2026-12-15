import type { Request, Response, NextFunction } from "express";
import {
  WorkspaceInvitationService,
  workspaceInvitationService,
} from "./workspace-invitation.service.js";
import { sendSuccess } from "../../lib/response.js";
import { BadRequestError, UnauthorizedError } from "../../errors/app.error.js";
import type {
  CreateWorkspaceInvitationInput,
  ListReceivedInvitationsQueryInput,
  ListWorkspaceInvitationsQueryInput,
  RespondToInvitationInput,
} from "./workspace-invitation.validator.js";

export class WorkspaceInvitationController {
  constructor(
    private readonly service: WorkspaceInvitationService = workspaceInvitationService,
  ) {}

  /**
   * POST /api/workspaces/:workspaceId/invitations
   * Creates a new workspace invitation (restricted to OWNER or ADMIN).
   */
  createInvitation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const params = (res.locals.params ?? req.params) as {
        workspaceId?: string;
      };
      const workspaceId = params.workspaceId;

      if (!workspaceId) {
        throw new BadRequestError("Workspace ID is required");
      }

      const body = (res.locals.body ?? req.body) as {
        email: string;
        role: CreateWorkspaceInvitationInput["role"];
      };

      const invitation = await this.service.createInvitation(req.user.id, {
        workspaceId,
        email: body.email,
        role: body.role,
      });

      sendSuccess(res, invitation, 201);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/invitations/received
   * Lists invitations received by the authenticated recipient.
   */
  listReceivedInvitations = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const query = (res.locals.query ?? req.query) as ListReceivedInvitationsQueryInput;

      const invitations = await this.service.listReceivedInvitations(
        req.user.id,
        query,
      );

      sendSuccess(res, invitations, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces/:workspaceId/invitations
   * Lists invitations for a workspace (restricted to OWNER or ADMIN).
   */
  listWorkspaceInvitations = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const params = (res.locals.params ?? req.params) as {
        workspaceId?: string;
      };
      const workspaceId = params.workspaceId;

      if (!workspaceId) {
        throw new BadRequestError("Workspace ID is required");
      }

      const query = (res.locals.query ?? req.query) as ListWorkspaceInvitationsQueryInput;

      const invitations = await this.service.listWorkspaceInvitations(
        req.user.id,
        workspaceId,
        query,
      );

      sendSuccess(res, invitations, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/invitations/:invitationId/respond
   * Accepts or declines an invitation (restricted to intended invitee).
   */
  respondToInvitation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const params = (res.locals.params ?? req.params) as {
        invitationId?: string;
        id?: string;
      };
      const invitationId = params.invitationId ?? params.id;

      if (!invitationId) {
        throw new BadRequestError("Invitation ID is required");
      }

      const body = (res.locals.body ?? req.body) as RespondToInvitationInput;

      const invitation = await this.service.respondToInvitation(
        req.user.id,
        invitationId,
        body,
      );

      sendSuccess(res, invitation, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/invitations/:invitationId/cancel
   * Cancels a pending invitation (restricted to workspace OWNER or ADMIN).
   */
  cancelInvitation = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const params = (res.locals.params ?? req.params) as {
        invitationId?: string;
        id?: string;
      };
      const invitationId = params.invitationId ?? params.id;

      if (!invitationId) {
        throw new BadRequestError("Invitation ID is required");
      }

      const invitation = await this.service.cancelInvitation(
        req.user.id,
        invitationId,
      );

      sendSuccess(res, invitation, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const workspaceInvitationController =
  new WorkspaceInvitationController();

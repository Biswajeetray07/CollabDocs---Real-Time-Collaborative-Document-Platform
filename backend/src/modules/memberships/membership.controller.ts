import type { Request, Response, NextFunction } from "express";
import { membershipService } from "./membership.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type {
  ChangeRoleInput,
  TransferOwnershipInput,
} from "./membership.validator.js";

export class MembershipController {
  /**
   * GET /api/workspaces/:workspaceId/members
   * Returns all active members in the workspace.
   */
  list = async (
    req: Request<{ workspaceId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      const members = await membershipService.listMembers(
        req.user.id,
        workspaceId,
      );

      sendSuccess(res, members, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/workspaces/:workspaceId/members/:userId
   * Promotes or demotes an existing workspace member.
   */
  changeRole = async (
    req: Request<{ workspaceId: string; userId: string }, unknown, ChangeRoleInput>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, userId } = req.params;
      const updatedMember = await membershipService.changeMemberRole(
        req.user.id,
        workspaceId,
        userId,
        req.body,
      );

      sendSuccess(res, updatedMember, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /api/workspaces/:workspaceId/members/:userId
   * Removes (kicks) an existing member from the workspace.
   */
  remove = async (
    req: Request<{ workspaceId: string; userId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, userId } = req.params;
      const result = await membershipService.removeMember(
        req.user.id,
        workspaceId,
        userId,
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/workspaces/:workspaceId/transfer-ownership
   * Transfers workspace ownership from the current OWNER to a target member.
   */
  transferOwnership = async (
    req: Request<{ workspaceId: string }, unknown, TransferOwnershipInput>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      const updatedNewOwner = await membershipService.transferOwnership(
        req.user.id,
        workspaceId,
        req.body,
      );

      sendSuccess(res, updatedNewOwner, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /api/workspaces/:workspaceId/membership
   * Allows the authenticated user to voluntarily leave the workspace.
   */
  leave = async (
    req: Request<{ workspaceId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      const result = await membershipService.leaveWorkspace(
        req.user.id,
        workspaceId,
      );

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const membershipController = new MembershipController();

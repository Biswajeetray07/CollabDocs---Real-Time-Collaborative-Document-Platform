import { workspaceRepository } from "./workspace.repository.js";
import { commentRepository } from "../comments/comment.repository.js";
import { prisma } from "../../lib/prisma.js";
import {
  toWorkspaceDTO,
  toWorkspaceDetailDTO,
  type WorkspaceDTO,
  type WorkspaceDetailDTO,
} from "./workspace.dto.js";
import type {
  CreateWorkspaceInput,
  UpdateWorkspaceInput,
} from "./workspace.validator.js";
import { WorkspaceRole, Prisma } from "../../generated/prisma/client.js";
import { NotFoundError, ForbiddenError } from "../../errors/app.error.js";
import { membershipSocketEmitter } from "../memberships/membership.socket-emitter.js";
import { logger } from "../../lib/logger.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import { workspaceChanges } from "../workspace-events/workspace-changes.js";

export class WorkspaceService {
  /**
   * Creates a new workspace and sets the creator as OWNER.
   */
  async createWorkspace(
    userId: string,
    input: CreateWorkspaceInput,
  ): Promise<WorkspaceDTO> {
    const { workspace, membership } =
      await workspaceRepository.createWorkspaceWithOwner({
        name: input.name,
        userId,
      });

    return toWorkspaceDTO(workspace, membership.role);
  }

  /**
   * Lists all workspaces where the user is an active member.
   */
  async getUserWorkspaces(userId: string): Promise<WorkspaceDTO[]> {
    const memberships =
      await workspaceRepository.findWorkspacesByUserId(userId);

    return memberships.map((m) => toWorkspaceDTO(m.workspace, m.role));
  }

  /**
   * Retrieves a specific workspace by ID.
   *
   * Security Rule:
   * If the workspace does not exist OR the user is not a member,
   * returns 404 NotFoundError to prevent tenant ID enumeration.
   */
  async getWorkspaceById(
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceDetailDTO> {
    const workspace = await workspaceRepository.findByIdWithUserMembership(
      workspaceId,
      userId,
    );

    // If workspace doesn't exist OR user has no membership in it
    if (!workspace || workspace.memberships.length === 0) {
      throw new NotFoundError("Workspace not found");
    }

    const userRole = workspace.memberships[0].role;
    const membersCount = workspace._count.memberships;

    return toWorkspaceDetailDTO(workspace, userRole, membersCount);
  }

  /**
   * Renames/updates a workspace.
   *
   * Authorization Policy:
   * Only OWNER or ADMIN can rename/update workspace details.
   */
  async updateWorkspace(
    workspaceId: string,
    userId: string,
    input: UpdateWorkspaceInput,
  ): Promise<WorkspaceDTO> {
    // 1. Verify membership
    const membership = await workspaceRepository.findMembership(
      workspaceId,
      userId,
    );

    if (!membership) {
      throw new NotFoundError("Workspace not found");
    }

    // 2. Authorization policy check
    if (
      membership.role !== WorkspaceRole.OWNER &&
      membership.role !== WorkspaceRole.ADMIN
    ) {
      throw new ForbiddenError(
        "You do not have permission to update this workspace",
      );
    }

    // 3. Perform update. REL-03: the workspace can be deleted between the membership check
    //    and this write; Prisma then raises P2025, which is the same "Workspace not found".
    try {
      const updated = await workspaceRepository.updateWorkspace(workspaceId, {
        name: input.name,
      });

      // Members' open tabs show the new name (post-commit, fire-and-forget)
      workspaceChanges.notify(workspaceId, ["workspace"]);

      return toWorkspaceDTO(updated, membership.role);
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2025"
      ) {
        throw new NotFoundError("Workspace not found");
      }
      throw error;
    }
  }

  /**
   * Deletes a workspace and all its associated data.
   *
   * Authorization Policy:
   * ONLY the OWNER can delete a workspace.
   */
  async deleteWorkspace(
    workspaceId: string,
    userId: string,
  ): Promise<{ message: string }> {
    // 1. Verify membership
    const membership = await workspaceRepository.findMembership(
      workspaceId,
      userId,
    );

    if (!membership) {
      throw new NotFoundError("Workspace not found");
    }

    // 2. Authorization policy: strict OWNER check
    if (membership.role !== WorkspaceRole.OWNER) {
      throw new ForbiddenError(
        "Only the workspace owner can delete this workspace",
      );
    }

    // 3. Delete in one transaction (DATA-03). Comments have no FK to documents, so the
    //    workspace cascade cannot remove them: delete the comments of this workspace's
    //    documents first, then the workspace (PostgreSQL cascades memberships, folders,
    //    documents and their content/versions/overrides, invitations and chat; notifications
    //    are kept with workspaceId/documentId set to NULL). If any step fails, all roll back.
    //
    //    DATA-08 lock order, each step a separate statement:
    //    workspace row (FOR NO KEY UPDATE) → memberships (ORDER BY id FOR UPDATE) →
    //    documents (ORDER BY id FOR UPDATE) → comment cleanup → delete.
    //    The document locks make concurrent comment creation either commit before them (and
    //    be removed by the cleanup, a later statement with a fresh snapshot) or wait and then
    //    find the document gone (404).
    //
    //    RT-02: the membership lock also returns the member user IDs (the actor included),
    //    which are notified after the commit.
    const memberUserIds = await prisma.$transaction(
      async (tx) => {
        const workspaceExists = await workspaceRepository.lockWorkspaceForNoKeyUpdate(
          workspaceId,
          tx,
        );
        if (!workspaceExists) {
          // Deleted concurrently after the membership check above
          throw new NotFoundError("Workspace not found");
        }
        const lockedMemberships = await workspaceRepository.lockMembershipsForUpdate(
          workspaceId,
          tx,
        );
        await workspaceRepository.lockDocumentsForUpdate(workspaceId, tx);

        await commentRepository.deleteByWorkspaceDocuments(workspaceId, tx);
        await workspaceRepository.deleteWorkspace(workspaceId, tx);

        return lockedMemberships.map((membership) => membership.userId);
      },
      {
        maxWait: 10000,
        timeout: 10000,
      },
    );

    // 4. Post-commit (RT-02): tell every former member, the actor's other tabs included, and
    //    evict their sockets from the workspace chat room. Each member is attempted
    //    independently; a failure is logged and never fails the committed deletion.
    //    A membership created by a concurrent invitation acceptance after the membership lock
    //    above is removed by the cascade but is not in this list (accepted limitation; the
    //    DATA-08 lock strategy is unchanged).
    //    Live editing sessions of the workspace's documents are closed first.
    collaborationHooks.workspaceDeleted(workspaceId);
    for (const memberUserId of memberUserIds) {
      try {
        await membershipSocketEmitter.emitMembershipRevoked(
          memberUserId,
          workspaceId,
          "WORKSPACE_DELETED",
        );
      } catch (err) {
        logger.error(
          { err, memberUserId, workspaceId, actorUserId: userId },
          "Failed to emit workspace membership revoked event after workspace deletion",
        );
      }
    }

    return { message: "Workspace deleted successfully" };
  }
}

export const workspaceService = new WorkspaceService();

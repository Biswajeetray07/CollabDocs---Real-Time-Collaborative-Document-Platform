import { workspaceRepository } from "./workspace.repository.js";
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
import { WorkspaceRole } from "../../generated/prisma/client.js";
import { NotFoundError, ForbiddenError } from "../../errors/app.error.js";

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

    // 3. Perform update
    const updated = await workspaceRepository.updateWorkspace(workspaceId, {
      name: input.name,
    });

    return toWorkspaceDTO(updated, membership.role);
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

    // 3. Perform deletion (PostgreSQL cascades memberships)
    await workspaceRepository.deleteWorkspace(workspaceId);

    return { message: "Workspace deleted successfully" };
  }
}

export const workspaceService = new WorkspaceService();

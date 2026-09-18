import { prisma } from "../../lib/prisma.js";
import { WorkspaceRole } from "../../generated/prisma/client.js";

export class WorkspaceRepository {
  /**
   * Atomically creates a new Workspace and its initial OWNER membership.
   * Uses a Prisma transaction so neither can exist without the other.
   */
  async createWorkspaceWithOwner(data: { name: string; userId: string }) {
    return prisma.$transaction(async (tx) => {
      // 1. Create the workspace record
      const workspace = await tx.workspace.create({
        data: {
          name: data.name,
        },
      });

      // 2. Create the creator's membership as OWNER
      const membership = await tx.workspaceMembership.create({
        data: {
          workspaceId: workspace.id,
          userId: data.userId,
          role: WorkspaceRole.OWNER,
        },
      });

      return { workspace, membership };
    });
  }

  /**
   * Finds all workspaces the given user is a member of.
   * Queries workspace_memberships using the index on userId,
   * joining the workspace details.
   */
  async findWorkspacesByUserId(userId: string) {
    return prisma.workspaceMembership.findMany({
      where: { userId },
      include: {
        workspace: true,
      },
      orderBy: {
        createdAt: "desc",
      },
    });
  }

  /**
   * Finds a workspace by ID, including the requesting user's membership
   * and the total member count in a single query.
   */
  async findByIdWithUserMembership(workspaceId: string, userId: string) {
    return prisma.workspace.findUnique({
      where: { id: workspaceId },
      include: {
        memberships: {
          where: { userId },
        },
        _count: {
          select: { memberships: true },
        },
      },
    });
  }

  /**
   * Looks up a specific user's membership record in a workspace.
   * Uses the composite unique index (workspaceId_userId).
   */
  async findMembership(workspaceId: string, userId: string) {
    return prisma.workspaceMembership.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId,
        },
      },
    });
  }

  /**
   * Updates workspace fields (e.g. name).
   */
  async updateWorkspace(workspaceId: string, data: { name: string }) {
    return prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        name: data.name,
      },
    });
  }

  /**
   * Deletes a workspace by ID.
   * Cascade deletes all memberships in PostgreSQL.
   */
  async deleteWorkspace(workspaceId: string) {
    return prisma.workspace.delete({
      where: { id: workspaceId },
    });
  }
}

export const workspaceRepository = new WorkspaceRepository();

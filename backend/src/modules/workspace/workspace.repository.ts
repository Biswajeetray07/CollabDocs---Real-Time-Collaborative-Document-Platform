import { prisma } from "../../lib/prisma.js";
import { WorkspaceRole, type Prisma } from "../../generated/prisma/client.js";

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
   * Finds a workspace by ID.
   */
  async findById(
    workspaceId: string,
    client: import("../../generated/prisma/client.js").Prisma.TransactionClient | typeof prisma = prisma,
  ) {
    return client.workspace.findUnique({
      where: { id: workspaceId },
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

  // ─── Workspace-deletion locks (DATA-08) ────────────────────────────────────
  // Taken by deleteWorkspace in this order, each as its own statement:
  // workspace row → memberships (sorted) → documents (sorted). Must run inside a transaction.

  /**
   * Locks the workspace row FOR NO KEY UPDATE and reports whether it exists.
   * Conflicts with moveFolder (same mode, also taken first) and workspace renames, so those
   * serialize with deletion. Deliberately NOT FOR UPDATE: inserts referencing the workspace
   * (notifications, memberships, documents, folders) take FOR KEY SHARE on it, which this mode
   * does not block. Several of those writers already hold a membership or invitation row, so
   * blocking them here would close a lock cycle with the membership lock and cascade below.
   */
  async lockWorkspaceForNoKeyUpdate(
    workspaceId: string,
    client: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await client.$queryRaw<{ id: string }[]>`
      SELECT id FROM "workspaces"
      WHERE id = ${workspaceId}
      FOR NO KEY UPDATE
    `;
    return rows.length > 0;
  }

  /**
   * DATA-08: locks the workspace row FOR SHARE for document creation, and reports whether it
   * exists. FOR SHARE conflicts with deletion's FOR NO KEY UPDATE (and with moveFolder and
   * renames, which use the same mode) but not with other FOR SHARE or FOR KEY SHARE holders, so
   * concurrent creations and FK-checking inserts are unaffected. Held until the creating
   * transaction commits: either the creation commits before the deletion takes its workspace
   * lock (so the deletion's later document-lock statement sees and removes the new document),
   * or the creation waits and then finds the workspace gone. Must be the first statement of
   * the transaction, so the creation holds nothing else while it waits.
   */
  async lockWorkspaceForShare(
    workspaceId: string,
    client: Prisma.TransactionClient,
  ): Promise<boolean> {
    const rows = await client.$queryRaw<{ id: string }[]>`
      SELECT id FROM "workspaces"
      WHERE id = ${workspaceId}
      FOR SHARE
    `;
    return rows.length > 0;
  }

  /**
   * Locks every membership row of the workspace FOR UPDATE in ID order (ORDER BY is applied
   * before the row locks are taken). Taken before any document lock, matching deleteFolder
   * (actor membership → folders → documents) and the single-row membership lockers
   * (setDocumentAccess, removeMember, leaveWorkspace, changeMemberRole), which therefore wait
   * here holding nothing that deletion needs. Returns the locked memberships `{ id, userId }`
   * in ID order; workspace deletion uses the user IDs to notify every member after the
   * commit (RT-02).
   */
  async lockMembershipsForUpdate(
    workspaceId: string,
    client: Prisma.TransactionClient,
  ): Promise<{ id: string; userId: string }[]> {
    return client.$queryRaw<{ id: string; userId: string }[]>`
      SELECT id, "userId" FROM "workspace_memberships"
      WHERE "workspaceId" = ${workspaceId}
      ORDER BY id
      FOR UPDATE
    `;
  }

  /**
   * Locks every document row of the workspace FOR UPDATE in ID order. FOR UPDATE conflicts
   * with comment creation's FOR KEY SHARE, so once this statement returns no comment can be
   * created on these documents until the deletion ends; a separate, later comment-cleanup
   * statement then sees every comment that committed while this one waited.
   * Returns the number of rows locked.
   */
  async lockDocumentsForUpdate(
    workspaceId: string,
    client: Prisma.TransactionClient,
  ): Promise<number> {
    const rows = await client.$queryRaw<{ id: string }[]>`
      SELECT id FROM "documents"
      WHERE "workspaceId" = ${workspaceId}
      ORDER BY id
      FOR UPDATE
    `;
    return rows.length;
  }

  /**
   * Deletes a workspace by ID.
   * Cascade deletes all memberships in PostgreSQL.
   */
  async deleteWorkspace(
    workspaceId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ) {
    return client.workspace.delete({
      where: { id: workspaceId },
    });
  }
}

export const workspaceRepository = new WorkspaceRepository();

import { prisma } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import { WorkspaceRole } from "../../generated/prisma/client.js";
import { ConflictError, NotFoundError } from "../../errors/app.error.js";

export class MembershipRepository {
  /**
   * Finds a specific user's membership in a workspace using the
   * composite unique constraint (workspaceId_userId).
   * Joins safe User profile fields and Workspace name.
   */
  async findMembership(
    workspaceId: string,
    userId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ) {
    return client.workspaceMembership.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId,
        },
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
          },
        },
      },
    });
  }

  /**
   * Acquires a row-level exclusive lock (SELECT ... FOR UPDATE) on a user's membership
   * inside the caller's transaction, and returns its id, or null if no membership exists.
   *
   * Lock-ordering convention: transactions that change a member's role/membership or the
   * member's document-access overrides take this lock FIRST (before touching document_access),
   * so they serialize instead of deadlocking. A subsequent read in the same transaction sees
   * the latest committed membership state.
   */
  async lockMembershipForUpdate(
    workspaceId: string,
    userId: string,
    client: Prisma.TransactionClient,
  ): Promise<{ id: string } | null> {
    const rows = await client.$queryRaw<{ id: string }[]>`
      SELECT id FROM "workspace_memberships"
      WHERE "workspaceId" = ${workspaceId} AND "userId" = ${userId}
      FOR UPDATE
    `;
    return rows[0] ?? null;
  }

  /**
   * RT-01: locks a user's membership row FOR KEY SHARE inside the caller's transaction and
   * returns its id and role, or null if no membership exists. Used by Socket.IO `chat:join`,
   * which joins the workspace chat room while this lock is held.
   *
   * FOR KEY SHARE conflicts with FOR UPDATE and DELETE (removeMember, leaveWorkspace,
   * setDocumentAccess and workspace deletion lock the row FOR UPDATE first), so a join and a
   * revocation of the same membership serialize: either the join completes first and the
   * revocation's post-commit eviction removes the socket, or the join waits and then finds no
   * row. It does not conflict with role updates (changeMemberRole, transferOwnership).
   */
  async lockMembershipForKeyShare(
    workspaceId: string,
    userId: string,
    client: Prisma.TransactionClient,
  ): Promise<{ id: string; role: WorkspaceRole } | null> {
    const rows = await client.$queryRaw<{ id: string; role: WorkspaceRole }[]>`
      SELECT id, role FROM "workspace_memberships"
      WHERE "workspaceId" = ${workspaceId} AND "userId" = ${userId}
      FOR KEY SHARE
    `;
    return rows[0] ?? null;
  }

  /**
   * The user ids of every current member of a workspace (for real-time fan-out).
   */
  async findMemberUserIds(
    workspaceId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<string[]> {
    const rows = await client.workspaceMembership.findMany({
      where: { workspaceId },
      select: { userId: true },
    });
    return rows.map((row) => row.userId);
  }

  /**
   * Finds all members belonging to a workspace.
   * Joins safe User profile fields.
   */
  async findWorkspaceMembers(
    workspaceId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ) {
    return client.workspaceMembership.findMany({
      where: { workspaceId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
          },
        },
      },
      orderBy: {
        createdAt: "asc",
      },
    });
  }

  /**
   * Atomically updates a membership role IF AND ONLY IF its current role
   * matches `expectedCurrentRole`.
   *
   * Concurrency Guard:
   * Prevents a stale authorization decision from overwriting a membership
   * whose role changed concurrently.
   */
  async updateMembershipRole(
    membershipId: string,
    newRole: WorkspaceRole,
    expectedCurrentRole: WorkspaceRole,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ) {
    const result = await client.workspaceMembership.updateMany({
      where: {
        id: membershipId,
        role: expectedCurrentRole,
      },
      data: {
        role: newRole,
      },
    });

    if (result.count === 0) {
      throw new ConflictError(
        "Member role has changed concurrently. Please refresh and try again.",
      );
    }

    // Retrieve and return the updated record with joined user profile.
    const updated = await client.workspaceMembership.findUnique({
      where: { id: membershipId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
          },
        },
      },
    });

    if (!updated) {
      throw new NotFoundError("Member not found");
    }

    return updated;
  }

  /**
   * Atomically deletes a membership record IF AND ONLY IF its current role
   * matches `expectedCurrentRole`.
   *
   * Concurrency Guard:
   * Prevents deleting a membership if its role changed concurrently.
   */
  async deleteMembership(
    membershipId: string,
    expectedCurrentRole: WorkspaceRole,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ) {
    const result = await client.workspaceMembership.deleteMany({
      where: {
        id: membershipId,
        role: expectedCurrentRole,
      },
    });

    if (result.count === 0) {
      throw new ConflictError(
        "Member state has changed concurrently. Operation aborted.",
      );
    }

    return { success: true };
  }

  /**
   * Atomically transfers workspace ownership within the caller-provided transaction.
   *
   * Concurrency & Invariant Guard:
   * Both mutations execute conditionally inside the caller's transaction:
   *
   * 1. Demotes current owner ONLY IF they are still OWNER.
   * 2. Promotes target member ONLY IF they are not already OWNER.
   *
   * If another ownership-changing operation modifies the relevant membership
   * state concurrently, a conditional update affects 0 rows, causing
   * ConflictError and rolling back the caller's transaction.
   */
  async transferOwnership(
    workspaceId: string,
    currentOwnerMembershipId: string,
    targetMembershipId: string,
    expectedTargetRole: WorkspaceRole,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ) {
    if (currentOwnerMembershipId === targetMembershipId) {
      throw new ConflictError(
        "Ownership transfer target cannot be the current owner.",
      );
    }

    // 1. Demote current owner atomically.
    const demoteResult = await client.workspaceMembership.updateMany({
      where: {
        id: currentOwnerMembershipId,
        workspaceId,
        role: WorkspaceRole.OWNER,
      },
      data: {
        role: WorkspaceRole.ADMIN,
      },
    });

    if (demoteResult.count === 0) {
      throw new ConflictError(
        "Ownership transfer failed: The workspace owner state has changed concurrently.",
      );
    }

    // 2. Promote target member atomically with expected current role guard.
    const promoteResult = await client.workspaceMembership.updateMany({
      where: {
        id: targetMembershipId,
        workspaceId,
        role: expectedTargetRole,
      },
      data: {
        role: WorkspaceRole.OWNER,
      },
    });

    if (promoteResult.count === 0) {
      throw new ConflictError(
        "Ownership transfer failed: Target member role or eligibility changed concurrently.",
      );
    }

    // 3. Fetch the updated new owner record to return.
    const updatedTarget = await client.workspaceMembership.findUnique({
      where: { id: targetMembershipId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
          },
        },
      },
    });

    if (!updatedTarget) {
      throw new NotFoundError("Target member not found");
    }

    return updatedTarget;
  }
}

export const membershipRepository = new MembershipRepository();
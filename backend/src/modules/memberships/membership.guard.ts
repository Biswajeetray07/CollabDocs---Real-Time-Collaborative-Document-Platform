import type { Prisma } from "../../generated/prisma/client.js";
import type { prisma } from "../../lib/prisma.js";
import { NotFoundError } from "../../errors/app.error.js";
import type { MembershipRepository } from "./membership.repository.js";

export type WorkspaceMembershipRecord = NonNullable<
  Awaited<ReturnType<MembershipRepository["findMembership"]>>
>;

/**
 * MAINT-02: the shared "actor must be a member of this workspace" check.
 *
 * Returns the membership, or throws NotFoundError("Workspace not found") so a non-member
 * cannot tell a workspace that exists from one that does not (anti-enumeration).
 *
 * The repository is passed in, so each service keeps using its own (injected or singleton)
 * instance and existing test mocks still apply. `client` is forwarded only when given, so a
 * call without a transaction reaches `findMembership(workspaceId, userId)` exactly as before.
 */
export async function getMembershipOrThrow(
  repo: Pick<MembershipRepository, "findMembership">,
  workspaceId: string,
  userId: string,
  client?: Prisma.TransactionClient | typeof prisma,
): Promise<WorkspaceMembershipRecord> {
  const membership =
    client === undefined
      ? await repo.findMembership(workspaceId, userId)
      : await repo.findMembership(workspaceId, userId, client);

  if (!membership) {
    throw new NotFoundError("Workspace not found");
  }

  return membership;
}

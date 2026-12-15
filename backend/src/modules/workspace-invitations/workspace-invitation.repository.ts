import { prisma } from "../../lib/prisma.js";
import type { Prisma, User, WorkspaceMembership, WorkspaceRole,} from "../../generated/prisma/client.js";
import { WorkspaceInvitationStatus } from "../../generated/prisma/client.js";
import type { RawWorkspaceInvitationRecord } from "./workspace-invitation.dto.js";

/**
 * Standard relations to include when retrieving invitation records
 * to satisfy the RawWorkspaceInvitationRecord and public DTO mapper contracts.
 * The invitee account is deliberately not joined: invitations are identified by
 * inviteeEmail, and exposing the linked account would reveal registration.
 */
export const WORKSPACE_INVITATION_INCLUDE = {
  workspace: {
    select: {
      id: true,
      name: true,
    },
  },
  inviter: {
    select: {
      id: true,
      name: true,
      email: true,
    },
  },
} as const;

export interface CreateInvitationData {
  workspaceId: string;
  inviterId: string;
  /** Linked account if the email is registered; null otherwise. */
  inviteeId: string | null;
  inviteeEmail: string;
  role: WorkspaceRole;
  expiresAt: Date;
}

export interface ListReceivedInvitationsOptions {
  status?: WorkspaceInvitationStatus;
  limit?: number;
  offset?: number;
}

export interface ListWorkspaceInvitationsOptions {
  status?: WorkspaceInvitationStatus;
  limit?: number;
  offset?: number;
}

export interface CreateWorkspaceMembershipData {
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
}

/**
 * Builds date-aware status filter predicates:
 * - PENDING: status == PENDING AND expiresAt > now
 * - EXPIRED: status == EXPIRED OR (status == PENDING AND expiresAt <= now)
 * - ACCEPTED / DECLINED / CANCELLED: exact status equality
 */
export function buildInvitationStatusFilter(
  status?: WorkspaceInvitationStatus,
  now: Date = new Date(),
): Prisma.WorkspaceInvitationWhereInput {
  if (!status) return {};

  if (status === WorkspaceInvitationStatus.PENDING) {
    return {
      status: WorkspaceInvitationStatus.PENDING,
      expiresAt: { gt: now },
    };
  }

  if (status === WorkspaceInvitationStatus.EXPIRED) {
    return {
      OR: [
        { status: WorkspaceInvitationStatus.EXPIRED },
        {
          status: WorkspaceInvitationStatus.PENDING,
          expiresAt: { lte: now },
        },
      ],
    };
  }

  return { status };
}

export class WorkspaceInvitationRepository {
  /**
   * 1. Find workspace membership
   * Checks whether a user already belongs to a workspace.
   */
  async findWorkspaceMembership(
    workspaceId: string,
    userId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<WorkspaceMembership | null> {
    return client.workspaceMembership.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId,
          userId,
        },
      },
    });
  }

  /**
   * 2. Find user by email
   * Retrieves an existing registered user using the normalized email.
   */
  async findUserByEmail(
    email: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<User | null> {
    return client.user.findUnique({
      where: { email },
    });
  }

  /**
   * Retrieves only the id and (normalized) email of a user by ID.
   */
  async findUserById(
    userId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<{ id: string; email: string } | null> {
    return client.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true },
    });
  }

  /**
   * 3. Create invitation
   * Creates a new workspace invitation record with required relations populated.
   */
  async createInvitation(
    data: CreateInvitationData,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<RawWorkspaceInvitationRecord> {
    return client.workspaceInvitation.create({
      data: {
        workspaceId: data.workspaceId,
        inviterId: data.inviterId,
        inviteeId: data.inviteeId,
        inviteeEmail: data.inviteeEmail,
        role: data.role,
        expiresAt: data.expiresAt,
      },
      include: WORKSPACE_INVITATION_INCLUDE,
    });
  }

  /**
   * 4. Find invitation by ID
   * Retrieves an invitation with workspace, inviter, and invitee relations.
   */
  async findById(
    id: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<RawWorkspaceInvitationRecord | null> {
    return client.workspaceInvitation.findUnique({
      where: { id },
      include: WORKSPACE_INVITATION_INCLUDE,
    });
  }


  /**
   * 5. Find pending invitation
   * Looks up an existing pending invitation for a workspace and invitee email,
   * regardless of whether that email belongs to a registered account.
   */
  async findPendingInvitation(
    workspaceId: string,
    inviteeEmail: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<RawWorkspaceInvitationRecord | null> {
    return client.workspaceInvitation.findFirst({
      where: {
        workspaceId,
        inviteeEmail,
        status: WorkspaceInvitationStatus.PENDING,
      },
      include: WORKSPACE_INVITATION_INCLUDE,
    });
  }

  /**
   * 6. List received invitations
   * Filters by the recipient's account email (so invitations sent before the account
   * existed are included) and optional status, newest first with pagination.
   * Accurately distinguishes between pending and expired invitations based on expiresAt.
   */
  async listReceivedInvitations(
    inviteeEmail: string,
    options: ListReceivedInvitationsOptions = {},
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<RawWorkspaceInvitationRecord[]> {
    const { status, limit, offset } = options;
    const statusFilter = buildInvitationStatusFilter(status);

    return client.workspaceInvitation.findMany({
      where: {
        inviteeEmail,
        ...statusFilter,
      },
      // API-03B: id breaks createdAt ties, so offset pages never overlap or skip rows
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      skip: offset,
      include: WORKSPACE_INVITATION_INCLUDE,
    });
  }

  /**
   * 7. List workspace invitations
   * Filters by workspace ID and optional status, ordered newest first with pagination.
   * Accurately distinguishes between pending and expired invitations based on expiresAt.
   */
  async listWorkspaceInvitations(
    workspaceId: string,
    options: ListWorkspaceInvitationsOptions = {},
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<RawWorkspaceInvitationRecord[]> {
    const { status, limit, offset } = options;
    const statusFilter = buildInvitationStatusFilter(status);

    return client.workspaceInvitation.findMany({
      where: {
        workspaceId,
        ...statusFilter,
      },
      // API-03B: id breaks createdAt ties, so offset pages never overlap or skip rows
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit,
      skip: offset,
      include: WORKSPACE_INVITATION_INCLUDE,
    });
  }

  /**
   * 8. Update invitation status conditionally if currently PENDING
   * Concurrency-safe atomic update: restricts update to matching invitation ID and PENDING status.
   * Supports optional checking that the invitation has not expired (expiresAt > now).
   * Returns Prisma.BatchPayload ({ count: number }) so caller can detect race conditions.
   */
  async updateStatusIfPending(
    id: string,
    status: WorkspaceInvitationStatus,
    client: Prisma.TransactionClient | typeof prisma = prisma,
    options?: { notExpired?: boolean },
  ): Promise<Prisma.BatchPayload> {
    const where: Prisma.WorkspaceInvitationWhereInput = {
      id,
      status: WorkspaceInvitationStatus.PENDING,
    };

    if (options?.notExpired) {
      where.expiresAt = { gt: new Date() };
    }

    return client.workspaceInvitation.updateMany({
      where,
      data: { status },
    });
  }

  /**
   * 9. Update invitation status conditionally if currently PENDING and not expired (expiresAt > now)
   * Concurrency-safe atomic update ensuring expired invitations cannot be accepted or declined.
   * Returns Prisma.BatchPayload ({ count: number }) so caller can detect race conditions.
   */
  async updateStatusIfPendingAndNotExpired(
    id: string,
    status: WorkspaceInvitationStatus,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Prisma.BatchPayload> {
    return this.updateStatusIfPending(id, status, client, { notExpired: true });
  }

  /**
   * Links an invitation to the account that accepted it (for invitations created
   * before the invited email was registered). No-op if already linked.
   */
  async linkInvitee(
    id: string,
    inviteeId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Prisma.BatchPayload> {
    return client.workspaceInvitation.updateMany({
      where: { id, inviteeId: null },
      data: { inviteeId },
    });
  }

  /**
   * 9. Create workspace membership
   * Creates a membership using the supplied transaction client for atomic acceptance.
   */
  async createWorkspaceMembership(
    data: CreateWorkspaceMembershipData,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<WorkspaceMembership> {
    return client.workspaceMembership.create({
      data: {
        workspaceId: data.workspaceId,
        userId: data.userId,
        role: data.role,
      },
    });
  }
}

export const workspaceInvitationRepository =
  new WorkspaceInvitationRepository();

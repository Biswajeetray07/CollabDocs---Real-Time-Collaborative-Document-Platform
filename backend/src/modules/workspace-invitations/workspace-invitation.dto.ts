import {
  Prisma,
  WorkspaceRole,
  WorkspaceInvitationStatus,
} from "../../generated/prisma/client.js";

/**
 * Basic public summary for users involved in an invitation (inviter/invitee).
 * Strictly omits sensitive information such as passwordHash, session tokens, etc.
 */
export interface InvitationUserDTO {
  id: string;
  name: string | null;
  email: string;
}

/**
 * Invitee as seen through an invitation: the addressed email only.
 * Account id/name are never exposed, so responses are identical whether or not
 * the email belongs to a registered account (prevents email enumeration).
 */
export interface InvitationInviteeDTO {
  email: string;
}

/**
 * Public Data Transfer Object for a workspace invitation.
 */
export interface WorkspaceInvitationDTO {
  id: string;
  workspaceId: string;
  workspaceName: string;
  inviter: InvitationUserDTO;
  invitee: InvitationInviteeDTO;
  role: WorkspaceRole;
  status: WorkspaceInvitationStatus;
  expiresAt: Date;
  createdAt: Date;
}

/**
 * Prisma query payload type for an invitation including required relations.
 * Reuses Prisma.WorkspaceInvitationGetPayload to prevent type drift from database queries.
 */
export type RawWorkspaceInvitationRecord =
  Prisma.WorkspaceInvitationGetPayload<{
    include: {
      workspace: {
        select: {
          id: true;
          name: true;
        };
      };
      inviter: {
        select: {
          id: true;
          name: true;
          email: true;
        };
      };
    };
  }>;

/**
 * Explicit mapper function: converts a database invitation record into a clean public DTO.
 * Explicitly requires the workspace relation so workspaceName is authoritative and never empty.
 */
export function toWorkspaceInvitationDTO(
  record: RawWorkspaceInvitationRecord,
): WorkspaceInvitationDTO {
  const isExpired =
    record.status === WorkspaceInvitationStatus.PENDING &&
    record.expiresAt.getTime() <= Date.now();

  const status = isExpired ? WorkspaceInvitationStatus.EXPIRED : record.status;

  return {
    id: record.id,
    workspaceId: record.workspaceId,
    workspaceName: record.workspace.name,
    inviter: {
      id: record.inviter.id,
      name: record.inviter.name,
      email: record.inviter.email,
    },
    invitee: {
      email: record.inviteeEmail,
    },
    role: record.role,
    status,
    expiresAt: record.expiresAt,
    createdAt: record.createdAt,
  };
}

/**
 * Explicit mapper function: converts an array of database invitation records into public DTOs.
 */
export function toWorkspaceInvitationListDTO(
  records: RawWorkspaceInvitationRecord[],
): WorkspaceInvitationDTO[] {
  return records.map(toWorkspaceInvitationDTO);
}

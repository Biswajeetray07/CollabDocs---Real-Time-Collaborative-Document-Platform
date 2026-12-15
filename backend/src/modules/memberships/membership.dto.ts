import type { WorkspaceRole } from "../../generated/prisma/client.js";

/**
 * WorkspaceMemberDTO
 * Represents a member within a workspace.
 * 
 * Explicit public API boundary: exposes only safe user profile fields.
 * Never exposes sensitive internal data (passwordHash, session tokens, OTPs, etc.).
 */
export interface WorkspaceMemberDTO {
  id: string;
  userId: string;
  email: string;
  name: string | null;
  role: WorkspaceRole;
  joinedAt: Date;
}

/**
 * Type representing the raw database record of a WorkspaceMembership
 * joined with its associated User profile fields.
 */
export interface RawMembershipWithUser {
  id: string;
  userId: string;
  role: WorkspaceRole;
  createdAt: Date;
  user: {
    email: string;
    name: string | null;
  };
}

/**
 * Transforms a raw database membership record with joined user into a safe WorkspaceMemberDTO.
 */
export function toWorkspaceMemberDTO(membership: RawMembershipWithUser): WorkspaceMemberDTO {
  return {
    id: membership.id,
    userId: membership.userId,
    email: membership.user.email,
    name: membership.user.name,
    role: membership.role,
    joinedAt: membership.createdAt,
  };
}

/**
 * Transforms an array of raw database membership records into an array of safe WorkspaceMemberDTOs.
 */
export function toWorkspaceMemberListDTO(memberships: RawMembershipWithUser[]): WorkspaceMemberDTO[] {
  return memberships.map(toWorkspaceMemberDTO);
}

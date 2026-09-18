import type { WorkspaceRole } from "../../generated/prisma/client.js";

/**
 * Basic Workspace DTO
 * Returned in list views, creation, and update responses.
 * Tells the authenticated user the workspace details and their role in it.
 */
export interface WorkspaceDTO {
  id: string;
  name: string;
  role: WorkspaceRole;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Workspace Member DTO
 * Represents a member within a workspace.
 * Only includes safe user profile fields (never passwordHash).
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
 * Detailed Workspace DTO
 * Returned when fetching a single workspace by ID.
 * Includes member count and optional member list.
 */
export interface WorkspaceDetailDTO extends WorkspaceDTO {
  membersCount: number;
}

/**
 * Mappers to convert raw database models into safe DTOs
 */
export function toWorkspaceDTO(
  workspace: {
    id: string;
    name: string;
    createdAt: Date;
    updatedAt: Date;
  },
  role: WorkspaceRole,
): WorkspaceDTO {
  return {
    id: workspace.id,
    name: workspace.name,
    role,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  };
}

export function toWorkspaceDetailDTO(
  workspace: {
    id: string;
    name: string;
    createdAt: Date;
    updatedAt: Date;
  },
  role: WorkspaceRole,
  membersCount: number,
): WorkspaceDetailDTO {
  return {
    id: workspace.id,
    name: workspace.name,
    role,
    membersCount,
    createdAt: workspace.createdAt,
    updatedAt: workspace.updatedAt,
  };
}

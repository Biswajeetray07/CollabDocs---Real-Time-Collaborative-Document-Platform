import { z } from "zod";
import { WorkspaceRole, WorkspaceInvitationStatus } from "../../generated/prisma/client.js";

// Allowed roles for invitations (restricted to EDITOR and VIEWER)
export const allowedInvitationRoles = [WorkspaceRole.EDITOR, WorkspaceRole.VIEWER,] as const;

/**
 * Validation schema for creating a new workspace invitation.
 */
export const createWorkspaceInvitationSchema = z
  .object({
    workspaceId: z.string().uuid("Workspace ID must be a valid UUID"),
    email: z
      .string()
      .trim()
      .toLowerCase()
      .email("Please provide a valid email address"),
    role: z.enum(allowedInvitationRoles, {
      message: "Role must be either EDITOR or VIEWER",
    }),
  })
  .strict();

export type CreateWorkspaceInvitationInput = z.infer<
  typeof createWorkspaceInvitationSchema
>;

/**
 * Validation schema for invitation ID URL parameter.
 */
export const invitationIdParamSchema = z
  .object({
    invitationId: z.string().uuid("Invitation ID must be a valid UUID"),
  })
  .strict();

export type InvitationIdParamInput = z.infer<typeof invitationIdParamSchema>;

export type CancelInvitationParamInput = InvitationIdParamInput;

/**
 * Validation schema for query parameters when listing received invitations.
 */
export const listReceivedInvitationsQuerySchema = z.object({
  status: z
    .nativeEnum(WorkspaceInvitationStatus, {
      message:
        "Status must be one of: PENDING, ACCEPTED, DECLINED, CANCELLED, EXPIRED",
    })
    .optional(),
  limit: z.coerce
    .number()
    .int("Limit must be an integer")
    .min(1, "Limit must be at least 1")
    .max(100, "Limit cannot exceed 100")
    .default(20),
  offset: z.coerce
    .number()
    .int("Offset must be an integer")
    .min(0, "Offset cannot be negative")
    .default(0),
});

export type ListReceivedInvitationsQueryInput = z.infer<
  typeof listReceivedInvitationsQuerySchema
>;

/**
 * Validation schema for query parameters when listing sent invitations for a workspace.
 */
export const listSentInvitationsQuerySchema = z.object({
  workspaceId: z.string().uuid("Workspace ID must be a valid UUID"),
  status: z
    .nativeEnum(WorkspaceInvitationStatus, {
      message:
        "Status must be one of: PENDING, ACCEPTED, DECLINED, CANCELLED, EXPIRED",
    })
    .optional(),
  limit: z.coerce
    .number()
    .int("Limit must be an integer")
    .min(1, "Limit must be at least 1")
    .max(100, "Limit cannot exceed 100")
    .default(20),
  offset: z.coerce
    .number()
    .int("Offset must be an integer")
    .min(0, "Offset cannot be negative")
    .default(0),
});

export type ListSentInvitationsQueryInput = z.infer<
  typeof listSentInvitationsQuerySchema
>;

/**
 * Allowed status values when responding to an invitation.
 */
export const allowedResponseStatuses = [
  WorkspaceInvitationStatus.ACCEPTED,
  WorkspaceInvitationStatus.DECLINED,
] as const;

/**
 * Validation schema for responding to an invitation (accepts only ACCEPTED or DECLINED).
 */
export const respondToInvitationSchema = z
  .object({
    status: z.enum(allowedResponseStatuses, {
      message: "Status must be either ACCEPTED or DECLINED",
    }),
  })
  .strict();

export type RespondToInvitationInput = z.infer<
  typeof respondToInvitationSchema
>;

/**
 * Validation schema for workspace ID URL parameter.
 * Reuses workspaceId definition from createWorkspaceInvitationSchema.
 */
export const workspaceIdParamSchema = createWorkspaceInvitationSchema.pick({
  workspaceId: true,
});

export type WorkspaceIdParamInput = z.infer<typeof workspaceIdParamSchema>;

/**
 * Validation schema for invitation creation request body (workspaceId is provided in URL param).
 * Reuses email and role definitions from createWorkspaceInvitationSchema.
 */
export const createWorkspaceInvitationBodySchema =
  createWorkspaceInvitationSchema.omit({
    workspaceId: true,
  });

export type CreateWorkspaceInvitationBodyInput = z.infer<
  typeof createWorkspaceInvitationBodySchema
>;

/**
 * Validation schema for query parameters when listing sent invitations for a workspace
 * (workspaceId is provided in URL param).
 * Reuses status, limit, and offset definitions from listSentInvitationsQuerySchema.
 */
export const listWorkspaceInvitationsQuerySchema =
  listSentInvitationsQuerySchema.omit({
    workspaceId: true,
  });

export type ListWorkspaceInvitationsQueryInput = z.infer<
  typeof listWorkspaceInvitationsQuerySchema
>;

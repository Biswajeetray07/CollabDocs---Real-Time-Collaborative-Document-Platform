import { z } from "zod";
import { DocumentRole, WorkspaceRole } from "../../generated/prisma/client.js";

// ─── Event-Specific Data Payload Schemas ──────────────────────────────────

export const docAccessOverrideCreatedPayloadSchema = z
  .object({
    documentTitle: z.string().min(1, "Document title is required"),
    workspaceName: z.string().min(1, "Workspace name is required"),
    role: z.nativeEnum(DocumentRole, {
      message: "Role must be one of: VIEWER, COMMENTER, EDITOR",
    }),
  })
  .strict();

export type DocumentAccessOverrideCreatedPayload = z.infer<
  typeof docAccessOverrideCreatedPayloadSchema
>;

export const docAccessOverrideChangedPayloadSchema = z
  .object({
    documentTitle: z.string().min(1, "Document title is required"),
    workspaceName: z.string().min(1, "Workspace name is required"),
    role: z.nativeEnum(DocumentRole, {
      message: "Role must be one of: VIEWER, COMMENTER, EDITOR",
    }),
    previousRole: z.nativeEnum(DocumentRole, {
      message: "Previous role must be one of: VIEWER, COMMENTER, EDITOR",
    }),
  })
  .strict();

export type DocumentAccessOverrideChangedPayload = z.infer<
  typeof docAccessOverrideChangedPayloadSchema
>;

export const docAccessOverrideRemovedPayloadSchema = z
  .object({
    documentTitle: z.string().min(1, "Document title is required"),
    workspaceName: z.string().min(1, "Workspace name is required"),
    previousOverrideRole: z.nativeEnum(DocumentRole, {
      message: "Previous override role must be one of: VIEWER, COMMENTER, EDITOR",
    }),
    resultingInheritedRole: z.nativeEnum(WorkspaceRole, {
      message: "Resulting inherited role must be one of: OWNER, ADMIN, EDITOR, VIEWER",
    }),
  })
  .strict();

export type DocumentAccessOverrideRemovedPayload = z.infer<
  typeof docAccessOverrideRemovedPayloadSchema
>;

export const workspaceRoleChangedPayloadSchema = z
  .object({
    workspaceName: z.string().min(1, "Workspace name is required"),
    role: z.nativeEnum(WorkspaceRole, {
      message: "Role must be one of: OWNER, ADMIN, EDITOR, VIEWER",
    }),
    previousRole: z.nativeEnum(WorkspaceRole, {
      message: "Previous role must be one of: OWNER, ADMIN, EDITOR, VIEWER",
    }),
  })
  .strict();

export type WorkspaceRoleChangedPayload = z.infer<
  typeof workspaceRoleChangedPayloadSchema
>;

export const workspaceInvitationReceivedPayloadSchema = z
  .object({
    invitationId: z.string().uuid("Invitation ID must be a valid UUID"),
    workspaceName: z.string().min(1, "Workspace name is required"),
    role: z.nativeEnum(WorkspaceRole, {
      message: "Role must be one of: OWNER, ADMIN, EDITOR, VIEWER",
    }),
  })
  .strict();

export type WorkspaceInvitationReceivedPayload = z.infer<
  typeof workspaceInvitationReceivedPayloadSchema
>;

/** Longest reply excerpt stored in a COMMENT_REPLIED notification (plus a trailing "…"). */
export const REPLY_EXCERPT_MAX_LENGTH = 140;

export const commentRepliedPayloadSchema = z
  .object({
    documentTitle: z.string().min(1, "Document title is required"),
    workspaceName: z.string().min(1, "Workspace name is required"),
    threadId: z.string().uuid("Thread ID must be a valid UUID"),
    commentId: z.string().uuid("Comment ID must be a valid UUID"),
    excerpt: z
      .string()
      .min(1, "Excerpt is required")
      .max(REPLY_EXCERPT_MAX_LENGTH + 1, "Excerpt is too long"),
  })
  .strict();

export type CommentRepliedPayload = z.infer<typeof commentRepliedPayloadSchema>;

/**
 * PRD_REVIEW_REQUESTED, PRD_APPROVED, BLOG_PUBLISH_REQUESTED and BLOG_PUBLISHED: the names are
 * all there is to say.
 */
export const prdPayloadSchema = z
  .object({
    documentTitle: z.string().min(1, "Document title is required"),
    workspaceName: z.string().min(1, "Workspace name is required"),
  })
  .strict();

export type PrdPayload = z.infer<typeof prdPayloadSchema>;

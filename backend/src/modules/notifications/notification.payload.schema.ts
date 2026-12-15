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

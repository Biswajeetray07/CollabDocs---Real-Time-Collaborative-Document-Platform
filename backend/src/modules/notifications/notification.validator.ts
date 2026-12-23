import { z } from "zod";
import { NotificationEventType } from "../../generated/prisma/client.js";
import { BadRequestError } from "../../errors/app.error.js";
import { decodeNotificationCursor,encodeNotificationCursor,MAX_NOTIFICATION_CURSOR_LENGTH,type ValidatedNotificationCursor, } from "./notification.pagination.js";
import { docAccessOverrideCreatedPayloadSchema, docAccessOverrideChangedPayloadSchema, docAccessOverrideRemovedPayloadSchema, workspaceRoleChangedPayloadSchema, workspaceInvitationReceivedPayloadSchema, commentRepliedPayloadSchema, prdPayloadSchema, type DocumentAccessOverrideCreatedPayload, type DocumentAccessOverrideChangedPayload, type DocumentAccessOverrideRemovedPayload, type WorkspaceRoleChangedPayload, type WorkspaceInvitationReceivedPayload, type CommentRepliedPayload, } from "./notification.payload.schema.js";

// Re-export payload schemas and types for backward compatibility
export {
  docAccessOverrideCreatedPayloadSchema,
  docAccessOverrideChangedPayloadSchema,
  docAccessOverrideRemovedPayloadSchema,
  workspaceRoleChangedPayloadSchema,
  workspaceInvitationReceivedPayloadSchema,
  commentRepliedPayloadSchema,
};

export type {
  DocumentAccessOverrideCreatedPayload,
  DocumentAccessOverrideChangedPayload,
  DocumentAccessOverrideRemovedPayload,
  WorkspaceRoleChangedPayload,
  WorkspaceInvitationReceivedPayload,
  CommentRepliedPayload,
};

// ─── Creation Input Schemas (Discriminated by eventType) ───────────────────

const baseCreateNotificationInputSchema = z.object({
  recipientId: z.uuid("Recipient ID must be a valid UUID"),
  actorId: z.uuid("Actor ID must be a valid UUID"),
  workspaceId: z.uuid("Workspace ID must be a valid UUID"),
});

export const createDocAccessOverrideCreatedInputSchema =
  baseCreateNotificationInputSchema
    .extend({
      eventType: z.literal(
        NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
      ),
      documentId: z.string().uuid("Document ID must be a valid UUID"),
      data: docAccessOverrideCreatedPayloadSchema,
    })
    .strict();

export const createDocAccessOverrideChangedInputSchema =
  baseCreateNotificationInputSchema
    .extend({
      eventType: z.literal(
        NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CHANGED,
      ),
      documentId: z.string().uuid("Document ID must be a valid UUID"),
      data: docAccessOverrideChangedPayloadSchema,
    })
    .strict();

export const createDocAccessOverrideRemovedInputSchema =
  baseCreateNotificationInputSchema
    .extend({
      eventType: z.literal(
        NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_REMOVED,
      ),
      documentId: z.string().uuid("Document ID must be a valid UUID"),
      data: docAccessOverrideRemovedPayloadSchema,
    })
    .strict();

export const createWorkspaceRoleChangedInputSchema =
  baseCreateNotificationInputSchema
    .extend({
      eventType: z.literal(NotificationEventType.WORKSPACE_ROLE_CHANGED),
      documentId: z.undefined().optional(),
      data: workspaceRoleChangedPayloadSchema,
    })
    .strict();

export const createWorkspaceInvitationReceivedInputSchema =
  baseCreateNotificationInputSchema
    .extend({
      eventType: z.literal(
        NotificationEventType.WORKSPACE_INVITATION_RECEIVED,
      ),
      documentId: z.undefined().optional(),
      data: workspaceInvitationReceivedPayloadSchema,
    })
    .strict();

export const createCommentRepliedInputSchema = baseCreateNotificationInputSchema
  .extend({
    eventType: z.literal(NotificationEventType.COMMENT_REPLIED),
    documentId: z.string().uuid("Document ID must be a valid UUID"),
    data: commentRepliedPayloadSchema,
  })
  .strict();

const createPrdInputSchema = baseCreateNotificationInputSchema.extend({
  documentId: z.string().uuid("Document ID must be a valid UUID"),
  data: prdPayloadSchema,
});

export const createPrdReviewRequestedInputSchema = createPrdInputSchema
  .extend({ eventType: z.literal(NotificationEventType.PRD_REVIEW_REQUESTED) })
  .strict();

export const createPrdApprovedInputSchema = createPrdInputSchema
  .extend({ eventType: z.literal(NotificationEventType.PRD_APPROVED) })
  .strict();

export const createBlogPublishRequestedInputSchema = createPrdInputSchema
  .extend({ eventType: z.literal(NotificationEventType.BLOG_PUBLISH_REQUESTED) })
  .strict();

export const createBlogPublishedInputSchema = createPrdInputSchema
  .extend({ eventType: z.literal(NotificationEventType.BLOG_PUBLISHED) })
  .strict();

export const createNotificationInputSchema = z.discriminatedUnion("eventType", [
  createDocAccessOverrideCreatedInputSchema,
  createDocAccessOverrideChangedInputSchema,
  createDocAccessOverrideRemovedInputSchema,
  createWorkspaceRoleChangedInputSchema,
  createWorkspaceInvitationReceivedInputSchema,
  createCommentRepliedInputSchema,
  createPrdReviewRequestedInputSchema,
  createPrdApprovedInputSchema,
  createBlogPublishRequestedInputSchema,
  createBlogPublishedInputSchema,
]);

export type CreateCommentRepliedInput = z.infer<typeof createCommentRepliedInputSchema>;

export type CreateDocAccessOverrideCreatedInput = z.infer<
  typeof createDocAccessOverrideCreatedInputSchema
>;

export type CreateDocAccessOverrideChangedInput = z.infer<
  typeof createDocAccessOverrideChangedInputSchema
>;

export type CreateDocAccessOverrideRemovedInput = z.infer<
  typeof createDocAccessOverrideRemovedInputSchema
>;

export type CreateWorkspaceRoleChangedInput = z.infer<
  typeof createWorkspaceRoleChangedInputSchema
>;

export type CreateWorkspaceInvitationReceivedInput = z.infer<
  typeof createWorkspaceInvitationReceivedInputSchema
>;

export type CreateNotificationInput = z.infer<
  typeof createNotificationInputSchema
>;

export type ValidatedCreateNotificationInput = CreateNotificationInput;

// ─── Pagination Cursor Exports ────────────────────────────────────────────

// Re-export pagination helpers for backward compatibility
export {
  decodeNotificationCursor,
  encodeNotificationCursor,
  MAX_NOTIFICATION_CURSOR_LENGTH,
};

export type { ValidatedNotificationCursor };

// ─── Query Schema for Listing Inbox ───────────────────────────────────────

/**
 * Approved HTTP query schema for listing notifications.
 * - limit: integer in [1, 50], default 20. Coerces from query strings like "20".
 * - cursor: optional encoded Base64URL string; decodes and validates using decodeNotificationCursor.
 * - unreadOnly: accepts literal strings "true" and "false", defaults to false, transforms to boolean.
 * - Unknown query keys are stripped (not rejected via .strict()).
 */
export const listNotificationsQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int("Limit must be an integer")
    .min(1, "Limit must be at least 1")
    .max(50, "Limit cannot exceed 50")
    .default(20),
  cursor: z
    .unknown()
    .optional()
    .transform((val): string | undefined => {
      if (val === undefined) return undefined;
      if (typeof val !== "string") {
        throw new BadRequestError("Invalid pagination cursor");
      }
      decodeNotificationCursor(val);
      return val;
    }),
  unreadOnly: z
    .enum(["true", "false"])
    .default("false")
    .transform((val) => val === "true"),
});

export type ListNotificationsQueryInput = z.infer<
  typeof listNotificationsQuerySchema
>;

// ─── Route Param Schemas ──────────────────────────────────────────────────

export const notificationIdParamSchema = z
  .object({
    id: z.string().uuid("Notification ID must be a valid UUID"),
  })
  .strict();

export type NotificationIdParamInput = z.infer<
  typeof notificationIdParamSchema
>;



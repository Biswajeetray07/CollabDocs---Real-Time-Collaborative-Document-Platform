import { z } from "zod";

// ─── Route Param Schemas ──────────────────────────────────────────────────

export const workspaceIdParamSchema = z
  .object({
    workspaceId: z.string().uuid("Workspace ID must be a valid UUID"),
  })
  .strict();

export type WorkspaceIdParamInput = z.infer<typeof workspaceIdParamSchema>;

export const chatMessageParamsSchema = z
  .object({
    workspaceId: z.string().uuid("Workspace ID must be a valid UUID"),
    messageId: z.string().uuid("Message ID must be a valid UUID"),
  })
  .strict();

export type ChatMessageParamsInput = z.infer<typeof chatMessageParamsSchema>;

// ─── Request Body Schemas ─────────────────────────────────────────────────

export const sendMessageSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, "Message content cannot be empty")
      .max(5000, "Message content cannot exceed 5000 characters"),
    documentId: z
      .string()
      .uuid("Document ID must be a valid UUID")
      .nullable()
      .optional(),
    replyToMessageId: z
      .string()
      .uuid("Reply target message ID must be a valid UUID")
      .nullable()
      .optional(),
  })
  .strict();

export type SendMessageInput = z.infer<typeof sendMessageSchema>;

export const advanceReadCursorSchema = z
  .object({
    messageId: z.string().uuid("Message ID must be a valid UUID"),
  })
  .strict();

export type AdvanceReadCursorInput = z.infer<typeof advanceReadCursorSchema>;

// ─── Socket Event Schemas ──────────────────────────────────────────────────

export const chatRoomPayloadSchema = z
  .object({
    workspaceId: z.string().uuid("Workspace ID must be a valid UUID"),
  })
  .strict();

export type ChatRoomPayloadInput = z.infer<typeof chatRoomPayloadSchema>;

// ─── Query Schemas ────────────────────────────────────────────────────────

export const getMessagesQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int("Limit must be an integer")
    .min(1, "Limit must be at least 1")
    .max(50, "Limit cannot exceed 50")
    .default(30),
  cursor: z.string().optional(),
});

export type GetMessagesQueryInput = z.infer<typeof getMessagesQuerySchema>;


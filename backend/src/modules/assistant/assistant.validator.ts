import { z } from "zod";
import { DocumentType, PaperFormat } from "../../generated/prisma/client.js";
import { MAX_SUMMARY_LENGTH, MAX_TAG_LENGTH, MAX_TAGS } from "../blog/blog.validator.js";
import { MAX_SOURCES } from "../paper/paper.validator.js";

export const assistantParamsSchema = z
  .object({
    workspaceId: z.string().uuid("Workspace ID must be a valid UUID"),
  })
  .strict();

const messageSchema = z
  .object({
    role: z.enum(["user", "assistant"]),
    content: z.string().min(1).max(8_000, "A message cannot exceed 8000 characters"),
  })
  .strict();

// The document open in the user's editor. Its text comes from the user's own editor, so it is
// only ever what they can already see; canEdit only decides which buttons the panel offers.
const documentSchema = z
  .object({
    id: z.string().uuid("Document ID must be a valid UUID"),
    title: z.string().max(200),
    type: z.enum(DocumentType, "Invalid document type").optional(),
    text: z.string().max(300_000, "The document is too long for the assistant"),
    selection: z.string().max(8_000).nullable().optional(),
    beforeCursor: z.string().max(8_000).nullable().optional(),
    canEdit: z.boolean(),
    // The line of `text` each block starts on, so the AI can say which blocks to change.
    blocks: z.array(z.number().int().min(0).max(300_000)).max(50_000).optional(),
    // A blog post's summary and tags, which are not part of its text.
    post: z
      .object({
        summary: z.string().max(MAX_SUMMARY_LENGTH),
        tags: z.array(z.string().max(MAX_TAG_LENGTH)).max(MAX_TAGS),
      })
      .strict()
      .optional(),
    // A research paper's format and sources (each as one line), also not part of its text.
    paper: z
      .object({
        format: z.enum(PaperFormat, "Invalid paper format"),
        sources: z.array(z.string().max(300)).max(MAX_SOURCES),
      })
      .strict()
      .optional(),
  })
  .strict();

// Which cards exist and what each needs is checked by the AI service; here only the shape.
export const assistantChatSchema = z
  .object({
    card: z
      .string()
      .regex(/^[a-z_]{1,40}$/, "Unknown card")
      .nullable()
      .optional(),
    tone: z.enum(["formal", "casual", "friendly", "confident"]).nullable().optional(),
    messages: z.array(messageSchema).min(1).max(20),
    document: documentSchema.nullable().optional(),
    // The model chosen in the panel; the same ids as in ai-service/app/models.py.
    model: z.enum(["auto", "gpt-oss-20b", "qwen", "gpt-oss-120b", "nvidia"]).optional(),
    // "Ask again": the AI service writes a new answer instead of reusing a cached one.
    fresh: z.boolean().optional(),
  })
  .strict();

export type AssistantChatInput = z.infer<typeof assistantChatSchema>;

// 👍/👎 on an answer. The run id comes from the answer's `done` event and links the rating to
// the AI service's run log (which model, prompt version, timings). No answer text is sent.
export const assistantFeedbackSchema = z
  .object({
    runId: z.string().regex(/^[a-f0-9]{32}$/, "Invalid run ID"),
    rating: z.enum(["up", "down"]),
  })
  .strict();

export type AssistantFeedbackInput = z.infer<typeof assistantFeedbackSchema>;

export const assistantChatParamsSchema = assistantParamsSchema
  .extend({ chatId: z.string().uuid("Chat ID must be a valid UUID") })
  .strict();

export type AssistantChatParams = z.infer<typeof assistantChatParamsSchema>;

// A saved chat is only ever shown to the user who saved it, so what else a message holds is the
// panel's business; the request size limit bounds the whole.
export const saveAssistantChatSchema = z
  .object({
    title: z.string().trim().min(1).max(100),
    messages: z
      .array(z.looseObject({ id: z.string().max(64), role: z.enum(["user", "assistant"]) }))
      .min(1)
      .max(200, "A saved chat cannot exceed 200 messages"),
    // The revision this save is based on; 0 for a chat that was never saved.
    revision: z.number().int().min(0),
  })
  .strict();

export type SaveAssistantChatInput = z.infer<typeof saveAssistantChatSchema>;

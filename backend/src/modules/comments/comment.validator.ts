import { z } from "zod";
import { BadRequestError } from "../../errors/app.error.js";
import {
  DEFAULT_COMMENTS_LIMIT,
  MAX_COMMENTS_LIMIT,
  decodeCommentCursor,
} from "./comment.pagination.js";

/**
 * API-04: maximum comment length, matching the workspace chat message limit. Zod 4 measures
 * string min/max in Unicode code points (not UTF-16 units), so an emoji such as "😀" counts as
 * 1. Worst case is 4 UTF-8 bytes per code point, about 20 KB per comment.
 */
export const MAX_COMMENT_CONTENT_LENGTH = 5000;

/**
 * Comment content, identical for creation and editing: required string, trimmed first, then
 * non-empty (so whitespace-only is rejected) and at most MAX_COMMENT_CONTENT_LENGTH long
 * (surrounding whitespace does not count). Over-limit content is rejected, never truncated.
 */
const commentContentSchema = z
  .string("Content is required")
  .trim()
  .min(1, "Content cannot be empty")
  .max(
    MAX_COMMENT_CONTENT_LENGTH,
    `Content cannot exceed ${MAX_COMMENT_CONTENT_LENGTH} characters`,
  );

/** Longest quote kept with a line or selection comment; clients shorten longer selections. */
export const MAX_COMMENT_QUOTE_LENGTH = 1000;

/**
 * Longest encoded anchor position. A Yjs relative position is a few dozen bytes (client id,
 * clock, association); 512 base64 characters leave ample room and keep rows small.
 */
export const MAX_ANCHOR_POSITION_LENGTH = 512;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

const anchorPositionSchema = z
  .string("Invalid comment anchor")
  .max(MAX_ANCHOR_POSITION_LENGTH, "Invalid comment anchor")
  .regex(BASE64, "Invalid comment anchor");

/**
 * Where a line or selection comment sits: start and end positions in the live document, encoded
 * by the client. The server cannot check them against the document; it only bounds their size
 * and format, and stores them unchanged.
 */
export const commentAnchorSchema = z
  .object({ start: anchorPositionSchema, end: anchorPositionSchema })
  .strict();

export type CommentAnchor = z.infer<typeof commentAnchorSchema>;

/**
 * A new comment is one of:
 * - a general comment (content only),
 * - a line or selection comment (anchor + quote), starting a conversation,
 * - a reply (parentId): it belongs to its conversation's place, so it has no anchor of its own.
 */
export const createCommentSchema = z
  .object({
    content: commentContentSchema,
    targetType: z.enum(["DOCUMENT"]),
    targetId: z
      .string("Target ID is required")
      .trim()
      .min(1, "Target ID cannot be empty"),
    anchor: commentAnchorSchema.optional(),
    quote: z
      .string("Quote must be text")
      .trim()
      .min(1, "Quote cannot be empty")
      .max(MAX_COMMENT_QUOTE_LENGTH, `Quote cannot exceed ${MAX_COMMENT_QUOTE_LENGTH} characters`)
      .optional(),
    parentId: z
      .string("Parent comment ID must be text")
      .trim()
      .min(1, "Parent comment ID cannot be empty")
      .optional(),
  })
  .strict()
  .superRefine((input, ctx) => {
    if (input.parentId !== undefined && (input.anchor !== undefined || input.quote !== undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["parentId"],
        message: "A reply cannot have its own anchor or quote",
      });
      return;
    }
    if (input.anchor !== undefined && input.quote === undefined) {
      ctx.addIssue({ code: "custom", path: ["quote"], message: "Quote is required with an anchor" });
    }
    if (input.quote !== undefined && input.anchor === undefined) {
      ctx.addIssue({ code: "custom", path: ["anchor"], message: "Anchor is required with a quote" });
    }
  });

export type CreateCommentInput = z.infer<typeof createCommentSchema>;

/**
 * GET /api/comments query. API-03C: cursor pagination, newest first.
 * - limit: 1–50, default 20.
 * - cursor: optional opaque `nextCursor` from the previous page. It is validated here, like the
 *   notification cursor, so a malformed value is rejected with 400 "Invalid pagination cursor"
 *   before the service runs, and passed on as the original string.
 */
export const getCommentsQuerySchema = z
  .object({
    targetType: z.enum(["DOCUMENT"]),
    targetId: z
      .string("Target ID is required")
      .trim()
      .min(1, "Target ID cannot be empty"),
    limit: z.coerce
      .number()
      .int("Limit must be an integer")
      .min(1, "Limit must be at least 1")
      .max(MAX_COMMENTS_LIMIT, `Limit cannot exceed ${MAX_COMMENTS_LIMIT}`)
      .default(DEFAULT_COMMENTS_LIMIT),
    cursor: z
      .unknown()
      .optional()
      .transform((val): string | undefined => {
        if (val === undefined) return undefined;
        // Repeated `cursor` keys arrive as an array
        if (typeof val !== "string") {
          throw new BadRequestError("Invalid pagination cursor");
        }
        decodeCommentCursor(val);
        return val;
      }),
  })
  .strict();

export type GetCommentsQuery = z.infer<typeof getCommentsQuerySchema>;

/** GET /api/comments/threads: every open conversation of a document (no paging, capped). */
export const getOpenThreadsQuerySchema = z
  .object({
    targetType: z.enum(["DOCUMENT"]),
    targetId: z
      .string("Target ID is required")
      .trim()
      .min(1, "Target ID cannot be empty"),
  })
  .strict();

export type GetOpenThreadsQuery = z.infer<typeof getOpenThreadsQuerySchema>;

/**
 * GET /api/comments/threads/resolved: resolved conversations, newest first, paged like
 * GET /api/comments (same limit and cursor rules).
 */
export const getResolvedThreadsQuerySchema = getCommentsQuerySchema;

export type GetResolvedThreadsQuery = GetCommentsQuery;

/** PATCH /api/comments/:id/resolve */
export const resolveCommentSchema = z
  .object({
    resolved: z.boolean("Resolved must be true or false"),
  })
  .strict();

export type ResolveCommentInput = z.infer<typeof resolveCommentSchema>;

export const commentIdParamSchema = z
  .object({
    id: z
      .string("Comment ID is required")
      .trim()
      .min(1, "Comment ID cannot be empty"),
  })
  .strict();

export type CommentIdParamInput = z.infer<typeof commentIdParamSchema>;

export const updateCommentSchema = z
  .object({
    content: commentContentSchema,
  })
  .strict();

export type UpdateCommentInput = z.infer<typeof updateCommentSchema>;

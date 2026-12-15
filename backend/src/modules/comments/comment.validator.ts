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

export const createCommentSchema = z
  .object({
    content: commentContentSchema,
    targetType: z.enum(["DOCUMENT"]),
    targetId: z
      .string("Target ID is required")
      .trim()
      .min(1, "Target ID cannot be empty"),
  })
  .strict();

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

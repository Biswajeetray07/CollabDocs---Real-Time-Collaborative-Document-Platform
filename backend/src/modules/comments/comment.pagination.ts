import {
  MAX_TIMESTAMP_ID_CURSOR_LENGTH,
  decodeTimestampIdCursor,
  encodeTimestampIdCursor,
  type TimestampIdCursor,
} from "../../lib/pagination-cursor.js";

// API-03C: comment list pagination, same cursor convention as notifications and chat
// (opaque base64url JSON { createdAt, id }, strict decoding). MAINT-02: that convention now
// lives in lib/pagination-cursor.ts; these are the comment module's names for it.

/** Page size used when a comment listing does not specify `limit`. */
export const DEFAULT_COMMENTS_LIMIT = 20;

/** Largest page size a comment listing may request. */
export const MAX_COMMENTS_LIMIT = 50;

// ─── Pagination Cursor Types ──────────────────────────────────────────────

export type ValidatedCommentCursor = TimestampIdCursor;

// ─── Pagination Cursor Encoding & Decoding ────────────────────────────────

/** Maximum allowed character length for an encoded comment pagination cursor (see lib). */
export const MAX_COMMENT_CURSOR_LENGTH = MAX_TIMESTAMP_ID_CURSOR_LENGTH;

/**
 * Encodes the position of the last comment on a page ({ createdAt, id }) into an opaque
 * base64url string.
 */
export function encodeCommentCursor(cursor: ValidatedCommentCursor): string {
  return encodeTimestampIdCursor(cursor);
}

/**
 * Decodes an opaque base64url cursor string into a ValidatedCommentCursor.
 * Throws BadRequestError("Invalid pagination cursor") if the value is empty, oversized, not
 * canonical base64url, not a JSON object with exactly `createdAt` and `id`, has a timestamp
 * that is not a real canonical ISO-8601 UTC instant, or has a non-UUID id.
 */
export function decodeCommentCursor(cursorStr: string): ValidatedCommentCursor {
  return decodeTimestampIdCursor(cursorStr);
}

import { BadRequestError } from "../../errors/app.error.js";
import {
  MAX_TIMESTAMP_ID_CURSOR_LENGTH,
  decodeTimestampIdCursor,
  encodeTimestampIdCursor,
  isValidTimestampIdCursor,
  type TimestampIdCursor,
} from "../../lib/pagination-cursor.js";

// MAINT-02: the cursor format and strict decoding live in lib/pagination-cursor.ts (shared
// with notifications and comments); these are the chat module's names for it.

// ─── Pagination Cursor Types ──────────────────────────────────────────────

export type ValidatedChatCursor = TimestampIdCursor;

// ─── Pagination Cursor Encoding & Decoding ────────────────────────────────

/** Maximum allowed character length for an encoded chat pagination cursor (see lib). */
export const MAX_CHAT_CURSOR_LENGTH = MAX_TIMESTAMP_ID_CURSOR_LENGTH;

/**
 * Encodes a ValidatedChatCursor ({ createdAt, id }) into an opaque base64url string.
 * Validates the Date and UUID before serialization.
 */
export function encodeChatCursor(cursor: ValidatedChatCursor): string {
  if (!isValidTimestampIdCursor(cursor)) {
    throw new BadRequestError("Invalid cursor object for encoding");
  }
  return encodeTimestampIdCursor(cursor);
}

/**
 * Decodes an opaque base64url cursor string into a ValidatedChatCursor.
 * Throws BadRequestError("Invalid pagination cursor") if malformed, invalid base64url,
 * non-canonical base64url, non-JSON, missing/extra fields, invalid timestamp, or non-UUID id.
 */
export function decodeChatCursor(cursorStr: string): ValidatedChatCursor {
  return decodeTimestampIdCursor(cursorStr);
}

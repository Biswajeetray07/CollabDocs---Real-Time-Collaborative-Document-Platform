import {
  MAX_TIMESTAMP_ID_CURSOR_LENGTH,
  decodeTimestampIdCursor,
  encodeTimestampIdCursor,
  type TimestampIdCursor,
} from "../../lib/pagination-cursor.js";

// MAINT-02: the cursor format and strict decoding live in lib/pagination-cursor.ts (shared
// with chat and comments); these are the notification module's names for it.

// ─── Pagination Cursor Types ──────────────────────────────────────────────

export type ValidatedNotificationCursor = TimestampIdCursor;

// ─── Pagination Cursor Encoding & Decoding ────────────────────────────────

/** Maximum allowed character length for an encoded pagination cursor (see lib). */
export const MAX_NOTIFICATION_CURSOR_LENGTH = MAX_TIMESTAMP_ID_CURSOR_LENGTH;

/**
 * Encodes a ValidatedNotificationCursor ({ createdAt, id }) into an opaque base64url string.
 */
export function encodeNotificationCursor(
  cursor: ValidatedNotificationCursor,
): string {
  return encodeTimestampIdCursor(cursor);
}

/**
 * Decodes an opaque base64url cursor string into a ValidatedNotificationCursor.
 * Throws BadRequestError("Invalid pagination cursor") if malformed, invalid base64url,
 * non-canonical base64url, non-JSON, missing/extra fields, invalid timestamp, or non-UUID id.
 */
export function decodeNotificationCursor(
  cursorStr: string,
): ValidatedNotificationCursor {
  return decodeTimestampIdCursor(cursorStr);
}

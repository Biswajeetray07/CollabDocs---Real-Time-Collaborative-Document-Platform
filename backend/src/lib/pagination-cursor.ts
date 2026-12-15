import { BadRequestError } from "../errors/app.error.js";

/**
 * MAINT-02: the shared keyset-pagination cursor used by chat messages, notifications and
 * comments. Each module keeps its own exported names (e.g. `encodeChatCursor`) as thin
 * wrappers around these functions.
 *
 * Format: opaque unpadded base64url of the JSON `{"createdAt":"<ISO-8601 UTC>","id":"<uuid>"}`.
 */
export interface TimestampIdCursor {
  createdAt: Date;
  id: string;
}

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_8601_UTC_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/**
 * Maximum allowed character length for an encoded cursor.
 * The canonical cursor JSON payload is:
 * {"createdAt":"YYYY-MM-DDTHH:mm:ss.sssZ","id":"xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"}
 * which is exactly 84 UTF-8 bytes; unpadded base64url of 84 bytes is exactly 112 characters.
 * Longer strings are rejected before any decoding, Buffer allocation or JSON parsing.
 */
export const MAX_TIMESTAMP_ID_CURSOR_LENGTH = 112;

const INVALID_CURSOR_MESSAGE = "Invalid pagination cursor";

/** True when `cursor` is a `{ createdAt: valid Date, id: UUID }` object. */
export function isValidTimestampIdCursor(cursor: unknown): cursor is TimestampIdCursor {
  if (!cursor || typeof cursor !== "object") {
    return false;
  }
  const { createdAt, id } = cursor as Partial<TimestampIdCursor>;
  return (
    createdAt instanceof Date &&
    !isNaN(createdAt.getTime()) &&
    typeof id === "string" &&
    UUID_REGEX.test(id)
  );
}

/** Encodes `{ createdAt, id }` into an opaque base64url string. */
export function encodeTimestampIdCursor(cursor: TimestampIdCursor): string {
  const payload = {
    createdAt: cursor.createdAt.toISOString(),
    id: cursor.id,
  };
  return Buffer.from(JSON.stringify(payload), "utf-8").toString("base64url");
}

/**
 * Decodes an opaque base64url cursor string into `{ createdAt, id }`.
 * Throws BadRequestError("Invalid pagination cursor") if the value is empty, oversized, not
 * canonical base64url, not a JSON object with exactly `createdAt` and `id`, has a timestamp
 * that is not a real canonical ISO-8601 UTC instant, or has a non-UUID id.
 */
export function decodeTimestampIdCursor(cursorStr: string): TimestampIdCursor {
  if (typeof cursorStr !== "string" || cursorStr.length === 0) {
    throw new BadRequestError(INVALID_CURSOR_MESSAGE);
  }

  // Reject oversized strings before Base64URL decoding, Buffer allocation, or JSON parsing
  if (cursorStr.length > MAX_TIMESTAMP_ID_CURSOR_LENGTH) {
    throw new BadRequestError(INVALID_CURSOR_MESSAGE);
  }

  // Reject non-base64url characters (including whitespace, padding '=', '+', '/')
  if (!BASE64URL_REGEX.test(cursorStr)) {
    throw new BadRequestError(INVALID_CURSOR_MESSAGE);
  }

  try {
    const buf = Buffer.from(cursorStr, "base64url");

    // Reject non-canonical Base64URL representations (non-zero padding bits, invalid length)
    if (buf.toString("base64url") !== cursorStr) {
      throw new BadRequestError(INVALID_CURSOR_MESSAGE);
    }

    const parsed = JSON.parse(buf.toString("utf-8"));

    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new BadRequestError(INVALID_CURSOR_MESSAGE);
    }

    const keys = Object.keys(parsed);
    if (
      keys.length !== 2 ||
      !("createdAt" in parsed) ||
      !("id" in parsed) ||
      typeof parsed.createdAt !== "string" ||
      typeof parsed.id !== "string"
    ) {
      throw new BadRequestError(INVALID_CURSOR_MESSAGE);
    }

    if (!UUID_REGEX.test(parsed.id)) {
      throw new BadRequestError(INVALID_CURSOR_MESSAGE);
    }

    if (!ISO_8601_UTC_REGEX.test(parsed.createdAt)) {
      throw new BadRequestError(INVALID_CURSOR_MESSAGE);
    }

    // Rejects impossible dates (e.g. Feb 30) that the regex alone would accept
    const createdAt = new Date(parsed.createdAt);
    if (isNaN(createdAt.getTime()) || createdAt.toISOString() !== parsed.createdAt) {
      throw new BadRequestError(INVALID_CURSOR_MESSAGE);
    }

    return { createdAt, id: parsed.id };
  } catch (err) {
    if (err instanceof BadRequestError) {
      throw err;
    }
    throw new BadRequestError(INVALID_CURSOR_MESSAGE);
  }
}

import { describe, it, expect } from "vitest";
import {
  encodeCommentCursor,
  decodeCommentCursor,
  MAX_COMMENT_CURSOR_LENGTH,
  DEFAULT_COMMENTS_LIMIT,
  MAX_COMMENTS_LIMIT,
} from "./comment.pagination.js";
import { BadRequestError } from "../../errors/app.error.js";

// API-03C: comment cursor encoding and strict decoding.

const POSITION = {
  createdAt: new Date("2026-06-15T12:34:56.789Z"),
  id: "5f0c2a8e-3b1d-4c6e-9a7f-1234567890ab",
};

/** base64url of a raw string, or of a JSON-serialized value. */
function b64(value: unknown): string {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return Buffer.from(text, "utf-8").toString("base64url");
}

function expectInvalid(cursor: string) {
  expect(() => decodeCommentCursor(cursor)).toThrow(BadRequestError);
  expect(() => decodeCommentCursor(cursor)).toThrow("Invalid pagination cursor");
}

describe("comment pagination constants (API-03C)", () => {
  it("defaults to 20 per page with a maximum of 50", () => {
    expect(DEFAULT_COMMENTS_LIMIT).toBe(20);
    expect(MAX_COMMENTS_LIMIT).toBe(50);
  });
});

describe("encodeCommentCursor / decodeCommentCursor (API-03C)", () => {
  it("round-trips a position exactly, including milliseconds", () => {
    const decoded = decodeCommentCursor(encodeCommentCursor(POSITION));

    expect(decoded).toEqual(POSITION);
    expect(decoded.createdAt.getTime()).toBe(POSITION.createdAt.getTime());
  });

  it("produces an opaque base64url string of exactly the documented maximum length", () => {
    const encoded = encodeCommentCursor(POSITION);

    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(encoded).toHaveLength(MAX_COMMENT_CURSOR_LENGTH);
    expect(encoded).not.toContain(POSITION.id);
  });

  it("round-trips positions that share a timestamp but differ by id", () => {
    const a = { createdAt: POSITION.createdAt, id: "00000000-0000-4000-8000-000000000001" };
    const b = { createdAt: POSITION.createdAt, id: "00000000-0000-4000-8000-000000000002" };

    expect(decodeCommentCursor(encodeCommentCursor(a))).toEqual(a);
    expect(decodeCommentCursor(encodeCommentCursor(b))).toEqual(b);
    expect(encodeCommentCursor(a)).not.toBe(encodeCommentCursor(b));
  });

  describe("rejects malformed cursors with 400 Invalid pagination cursor", () => {
    const valid = { createdAt: "2026-06-15T12:34:56.789Z", id: POSITION.id };

    it.each([
      ["an empty string", ""],
      ["an oversized string", "A".repeat(MAX_COMMENT_CURSOR_LENGTH + 1)],
      ["non-base64url characters", "abc+/def"],
      ["base64 padding", `${b64(valid)}=`],
      ["whitespace", ` ${b64(valid)}`],
      ["a non-canonical encoding", "QR"],
      ["non-JSON content", b64("not json")],
      ["a JSON array", b64([valid.createdAt, valid.id])],
      ["JSON null", b64("null")],
      ["a JSON number", b64("42")],
      ["a missing id", b64({ createdAt: valid.createdAt })],
      ["a missing createdAt", b64({ id: valid.id })],
      ["an extra field", b64({ ...valid, targetId: "doc-1" })],
      ["a non-string id", b64({ createdAt: valid.createdAt, id: 42 })],
      ["a non-string createdAt", b64({ createdAt: 1767225600000, id: valid.id })],
      ["a non-UUID id", b64({ createdAt: valid.createdAt, id: "comment-1" })],
      ["a timestamp without milliseconds", b64({ createdAt: "2026-06-15T12:34:56Z", id: valid.id })],
      ["a timestamp with an offset", b64({ createdAt: "2026-06-15T12:34:56.789+00:00", id: valid.id })],
      ["an impossible date", b64({ createdAt: "2026-02-30T00:00:00.000Z", id: valid.id })],
      ["a non-date string", b64({ createdAt: "yesterday", id: valid.id })],
    ])("%s", (_label, cursor) => {
      expectInvalid(cursor);
    });
  });
});

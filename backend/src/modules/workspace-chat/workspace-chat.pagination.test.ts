import { describe, it, expect } from "vitest";
import {
  encodeChatCursor,
  decodeChatCursor,
  MAX_CHAT_CURSOR_LENGTH,
  type ValidatedChatCursor,
} from "./workspace-chat.pagination.js";
import { BadRequestError } from "../../errors/app.error.js";

describe("Workspace Chat Pagination Cursor", () => {
  const validId = "123e4567-e89b-12d3-a456-426614174000";
  const validIsoString = "2026-10-31T18:00:00.123Z";
  const validCreatedAt = new Date(validIsoString);

  const validCursor: ValidatedChatCursor = {
    createdAt: validCreatedAt,
    id: validId,
  };

  /**
   * Helper to encode any payload into base64url for decoding tests.
   */
  function toBase64Url(data: unknown): string {
    return Buffer.from(
      typeof data === "string" ? data : JSON.stringify(data),
      "utf-8",
    ).toString("base64url");
  }

  // ─── Encoding ─────────────────────────────────────────────────────────────

  describe("encodeChatCursor()", () => {
    it("encodes a ValidatedChatCursor into an opaque Base64URL string", () => {
      const encoded = encodeChatCursor(validCursor);
      expect(typeof encoded).toBe("string");
      expect(encoded.length).toBeGreaterThan(0);
      expect(/^[A-Za-z0-9_-]+$/.test(encoded)).toBe(true);
    });

    it("produces deterministic output for identical inputs", () => {
      const encoded1 = encodeChatCursor(validCursor);
      const encoded2 = encodeChatCursor({
        createdAt: new Date(validIsoString),
        id: validId,
      });
      expect(encoded1).toBe(encoded2);
    });

    it("produces an encoded string of exactly 112 characters matching MAX_CHAT_CURSOR_LENGTH", () => {
      const encoded = encodeChatCursor(validCursor);
      expect(encoded.length).toBe(MAX_CHAT_CURSOR_LENGTH);
      expect(MAX_CHAT_CURSOR_LENGTH).toBe(112);
    });

    it("does not contain URL-unsafe characters or Base64 padding '='", () => {
      const encoded = encodeChatCursor(validCursor);
      expect(encoded).not.toContain("=");
      expect(encoded).not.toContain("+");
      expect(encoded).not.toContain("/");
    });

    it("rejects non-object or null input", () => {
      expect(() => encodeChatCursor(null as unknown as ValidatedChatCursor)).toThrow(
        BadRequestError,
      );
      expect(() => encodeChatCursor(undefined as unknown as ValidatedChatCursor)).toThrow(
        BadRequestError,
      );
      expect(() => encodeChatCursor("not-a-cursor" as unknown as ValidatedChatCursor)).toThrow(
        BadRequestError,
      );
    });

    it("rejects cursor with invalid or missing Date", () => {
      expect(() =>
        encodeChatCursor({
          createdAt: new Date("invalid-date"),
          id: validId,
        }),
      ).toThrow(BadRequestError);

      expect(() =>
        encodeChatCursor({
          createdAt: "2026-10-31T18:00:00.123Z" as unknown as Date,
          id: validId,
        }),
      ).toThrow(BadRequestError);
    });

    it("rejects cursor with invalid or malformed UUID", () => {
      const invalidUuids = [
        "not-a-uuid",
        "123e4567-e89b-12d3-a456",
        "123e4567-e89b-12d3-a456-42661417400g", // non-hex character
        "",
        12345 as unknown as string,
      ];

      for (const badId of invalidUuids) {
        expect(() =>
          encodeChatCursor({
            createdAt: validCreatedAt,
            id: badId,
          }),
        ).toThrow(BadRequestError);
      }
    });

    it("throws BadRequestError with message 'Invalid cursor object for encoding'", () => {
      try {
        encodeChatCursor({ createdAt: new Date("bad"), id: validId });
        expect.fail("Expected encodeChatCursor to throw BadRequestError");
      } catch (err) {
        expect(err).toBeInstanceOf(BadRequestError);
        expect((err as BadRequestError).message).toBe(
          "Invalid cursor object for encoding",
        );
      }
    });
  });

  // ─── Decoding ─────────────────────────────────────────────────────────────

  describe("decodeChatCursor()", () => {
    describe("Valid cursors and round-trip", () => {
      it("roundtrips correctly: encodes a cursor and decodes it back to original values", () => {
        const encoded = encodeChatCursor(validCursor);
        const decoded = decodeChatCursor(encoded);

        expect(decoded.id).toBe(validCursor.id);
        expect(decoded.createdAt).toBeInstanceOf(Date);
        expect(decoded.createdAt.getTime()).toBe(validCursor.createdAt.getTime());
        expect(decoded.createdAt.toISOString()).toBe(validIsoString);
      });

      it("decodes a valid cursor generated from expected Base64URL JSON format", () => {
        const payload = {
          createdAt: "2026-05-15T08:30:00.456Z",
          id: "987fcdeb-51a2-43d7-9012-3456789abcde",
        };
        const rawBase64Url = toBase64Url(payload);

        const decoded = decodeChatCursor(rawBase64Url);
        expect(decoded.id).toBe(payload.id);
        expect(decoded.createdAt.toISOString()).toBe(payload.createdAt);
      });

      it("accepts valid uppercase UUIDs", () => {
        const uppercaseId = validId.toUpperCase();
        const payload = {
          createdAt: validIsoString,
          id: uppercaseId,
        };
        const cursor = toBase64Url(payload);
        const decoded = decodeChatCursor(cursor);
        expect(decoded.id).toBe(uppercaseId);
      });
    });

    describe("Empty and invalid input types", () => {
      it("rejects an empty string", () => {
        expect(() => decodeChatCursor("")).toThrow(BadRequestError);
        expect(() => decodeChatCursor("")).toThrow("Invalid pagination cursor");
      });

      it("rejects non-string inputs", () => {
        expect(() => decodeChatCursor(null as unknown as string)).toThrow(BadRequestError);
        expect(() => decodeChatCursor(undefined as unknown as string)).toThrow(BadRequestError);
        expect(() => decodeChatCursor(12345 as unknown as string)).toThrow(BadRequestError);
        expect(() => decodeChatCursor({} as unknown as string)).toThrow(BadRequestError);
        expect(() => decodeChatCursor([] as unknown as string)).toThrow(BadRequestError);
      });
    });

    describe("Cursor length validation", () => {
      it("rejects cursor strings exceeding MAX_CHAT_CURSOR_LENGTH (112 chars)", () => {
        const oversized = "a".repeat(MAX_CHAT_CURSOR_LENGTH + 1);
        expect(() => decodeChatCursor(oversized)).toThrow(BadRequestError);
        expect(() => decodeChatCursor(oversized)).toThrow("Invalid pagination cursor");
      });

      it("allows cursor strings within MAX_CHAT_CURSOR_LENGTH", () => {
        const encoded = encodeChatCursor(validCursor);
        expect(encoded.length).toBe(MAX_CHAT_CURSOR_LENGTH);
        expect(() => decodeChatCursor(encoded)).not.toThrow();
      });
    });

    describe("Base64URL encoding validation", () => {
      it("rejects invalid Base64URL characters such as '+', '/', whitespace, or symbols", () => {
        const invalidSamples = [
          "abc+def",
          "abc/def",
          "abc def",
          "abc\ndef",
          "abc\tdef",
          "abc!def",
          "abc@def",
          "abc#def",
          "abc$def",
        ];

        for (const sample of invalidSamples) {
          expect(() => decodeChatCursor(sample)).toThrow(BadRequestError);
          expect(() => decodeChatCursor(sample)).toThrow("Invalid pagination cursor");
        }
      });

      it("rejects padded Base64 strings containing '='", () => {
        expect(() => decodeChatCursor("YWJj=")).toThrow(BadRequestError);
        expect(() => decodeChatCursor("YWJj=")).toThrow("Invalid pagination cursor");
      });

      it("rejects non-canonical Base64URL encodings", () => {
        // "YR" decodes to 0x61, but re-encodes to canonical "YQ"
        expect(() => decodeChatCursor("YR")).toThrow(BadRequestError);
        expect(() => decodeChatCursor("YR")).toThrow("Invalid pagination cursor");

        // A single character Base64 string cannot decode to complete bytes
        expect(() => decodeChatCursor("A")).toThrow(BadRequestError);
      });

      it("rejects inputs with malformed or invalid Base64URL lengths", () => {
        const invalidLengthInputs = ["AAA", "AAAAA"];
        for (const input of invalidLengthInputs) {
          expect(() => decodeChatCursor(input)).toThrow(BadRequestError);
          expect(() => decodeChatCursor(input)).toThrow("Invalid pagination cursor");
        }
      });
    });

    describe("JSON structure validation", () => {
      it("rejects malformed JSON", () => {
        const malformedJsonCursor = toBase64Url("{createdAt:invalid-json");
        expect(() => decodeChatCursor(malformedJsonCursor)).toThrow(BadRequestError);
      });

      it("rejects JSON payloads that are not objects", () => {
        const nonObjectPayloads = [
          [1, 2, 3],
          "just a string",
          12345,
          true,
          null,
        ];

        for (const payload of nonObjectPayloads) {
          const cursor = toBase64Url(payload);
          expect(() => decodeChatCursor(cursor)).toThrow(BadRequestError);
          expect(() => decodeChatCursor(cursor)).toThrow("Invalid pagination cursor");
        }
      });

      it("rejects payloads missing required fields", () => {
        const missingCreatedAt = toBase64Url({ id: validId });
        const missingId = toBase64Url({ createdAt: validIsoString });

        expect(() => decodeChatCursor(missingCreatedAt)).toThrow(BadRequestError);
        expect(() => decodeChatCursor(missingId)).toThrow(BadRequestError);
      });

      it("rejects payloads with additional unexpected properties", () => {
        const extraField = toBase64Url({
          createdAt: validIsoString,
          id: validId,
          extra: "unexpected",
        });

        expect(() => decodeChatCursor(extraField)).toThrow(BadRequestError);
        expect(() => decodeChatCursor(extraField)).toThrow("Invalid pagination cursor");
      });

      it("rejects payloads with wrong property names", () => {
        const wrongKeys = toBase64Url({
          timestamp: validIsoString,
          uuid: validId,
        });

        expect(() => decodeChatCursor(wrongKeys)).toThrow(BadRequestError);
      });

      it("rejects payloads with non-string field types", () => {
        const nonStringCreatedAt = toBase64Url({
          createdAt: 1730400000000,
          id: validId,
        });
        const nonStringId = toBase64Url({
          createdAt: validIsoString,
          id: 123456,
        });

        expect(() => decodeChatCursor(nonStringCreatedAt)).toThrow(BadRequestError);
        expect(() => decodeChatCursor(nonStringId)).toThrow(BadRequestError);
      });
    });

    describe("UUID validation", () => {
      it("rejects an invalid UUID format", () => {
        const invalidUuids = [
          "not-a-uuid",
          "123e4567-e89b-12d3-a456",
          "123e4567-e89b-12d3-a456-42661417400g", // 'g' is non-hex
          "123e4567-e89b-12d3-a456-4266141740000", // too long
          "",
        ];

        for (const badId of invalidUuids) {
          const cursor = toBase64Url({ createdAt: validIsoString, id: badId });
          expect(() => decodeChatCursor(cursor)).toThrow(BadRequestError);
          expect(() => decodeChatCursor(cursor)).toThrow("Invalid pagination cursor");
        }
      });
    });

    describe("Timestamp validation", () => {
      it("rejects timestamps without millisecond precision", () => {
        const noMillis = "2026-10-31T18:00:00Z";
        const cursor = toBase64Url({ createdAt: noMillis, id: validId });
        expect(() => decodeChatCursor(cursor)).toThrow(BadRequestError);
      });

      it("rejects timestamps without UTC 'Z' timezone", () => {
        const withOffset = "2026-10-31T18:00:00.123+00:00";
        const cursor = toBase64Url({ createdAt: withOffset, id: validId });
        expect(() => decodeChatCursor(cursor)).toThrow(BadRequestError);
      });

      it("rejects malformed timestamp strings", () => {
        const malformed = [
          "not-a-date",
          "2026/10/31 18:00:00",
          "2026-10-31",
          "2026-13-31T18:00:00.123Z", // invalid month 13
        ];

        for (const dateStr of malformed) {
          const cursor = toBase64Url({ createdAt: dateStr, id: validId });
          expect(() => decodeChatCursor(cursor)).toThrow(BadRequestError);
        }
      });

      it("rejects invalid or impossible calendar dates", () => {
        // February 30th does not exist
        const impossibleDate = "2026-02-30T18:00:00.123Z";
        const cursor = toBase64Url({ createdAt: impossibleDate, id: validId });
        expect(() => decodeChatCursor(cursor)).toThrow(BadRequestError);
      });
    });

    describe("Error behavior confirmation", () => {
      it("confirms malformed cursors throw BadRequestError with message 'Invalid pagination cursor'", () => {
        const malformedSamples = [
          "",
          "bad_cursor",
          toBase64Url({ invalid: "payload" }),
        ];

        for (const sample of malformedSamples) {
          try {
            decodeChatCursor(sample);
            expect.fail("Expected decodeChatCursor to throw BadRequestError");
          } catch (err) {
            expect(err).toBeInstanceOf(BadRequestError);
            expect((err as BadRequestError).message).toBe("Invalid pagination cursor");
          }
        }
      });
    });
  });
});


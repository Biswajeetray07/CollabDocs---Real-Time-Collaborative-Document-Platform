import { describe, it, expect } from "vitest";
import {
  encodeNotificationCursor,
  decodeNotificationCursor,
  MAX_NOTIFICATION_CURSOR_LENGTH,
  type ValidatedNotificationCursor,
} from "./notification.pagination.js";
import { BadRequestError } from "../../errors/app.error.js";

describe("Notification Pagination Cursor", () => {
  const validId = "123e4567-e89b-12d3-a456-426614174000";
  const validIsoString = "2026-10-26T12:34:56.789Z";
  const validCreatedAt = new Date(validIsoString);

  const validCursor: ValidatedNotificationCursor = {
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

  describe("encodeNotificationCursor()", () => {
    it("encodes a ValidatedNotificationCursor into an opaque Base64URL string", () => {
      const encoded = encodeNotificationCursor(validCursor);
      expect(typeof encoded).toBe("string");
      expect(encoded.length).toBeGreaterThan(0);
      expect(/^[A-Za-z0-9_-]+$/.test(encoded)).toBe(true);
    });

    it("produces an encoded string of exactly 112 characters matching MAX_NOTIFICATION_CURSOR_LENGTH", () => {
      const encoded = encodeNotificationCursor(validCursor);
      expect(encoded.length).toBe(MAX_NOTIFICATION_CURSOR_LENGTH);
      expect(MAX_NOTIFICATION_CURSOR_LENGTH).toBe(112);
    });
  });

  describe("decodeNotificationCursor()", () => {
    describe("Valid cursors", () => {
      it("roundtrips correctly: encodes a cursor and decodes it back to original createdAt and id", () => {
        const encoded = encodeNotificationCursor(validCursor);
        const decoded = decodeNotificationCursor(encoded);

        expect(decoded.id).toBe(validCursor.id);
        expect(decoded.createdAt).toBeInstanceOf(Date);
        expect(decoded.createdAt.getTime()).toBe(validCursor.createdAt.getTime());
        expect(decoded.createdAt.toISOString()).toBe(validIsoString);
      });

      it("decodes a valid cursor using the expected Base64URL JSON format", () => {
        const payload = {
          createdAt: "2026-05-15T08:00:00.000Z",
          id: "987fcdeb-51a2-43d7-9012-3456789abcde",
        };
        const rawBase64Url = toBase64Url(payload);

        const decoded = decodeNotificationCursor(rawBase64Url);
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
        const decoded = decodeNotificationCursor(cursor);
        expect(decoded.id).toBe(uppercaseId);
      });
    });

    describe("Empty and invalid input types", () => {
      it("rejects an empty string", () => {
        expect(() => decodeNotificationCursor("")).toThrow(BadRequestError);
        expect(() => decodeNotificationCursor("")).toThrow("Invalid pagination cursor");
      });

      it("rejects non-string inputs", () => {
        expect(() => decodeNotificationCursor(null as unknown as string)).toThrow(BadRequestError);
        expect(() => decodeNotificationCursor(undefined as unknown as string)).toThrow(BadRequestError);
        expect(() => decodeNotificationCursor(12345 as unknown as string)).toThrow(BadRequestError);
        expect(() => decodeNotificationCursor({} as unknown as string)).toThrow(BadRequestError);
      });
    });

    describe("Cursor length validation", () => {
      it("rejects a cursor longer than MAX_NOTIFICATION_CURSOR_LENGTH", () => {
        const oversized = "a".repeat(MAX_NOTIFICATION_CURSOR_LENGTH + 1);
        expect(() => decodeNotificationCursor(oversized)).toThrow(BadRequestError);
        expect(() => decodeNotificationCursor(oversized)).toThrow("Invalid pagination cursor");
      });
    });

    describe("Base64URL encoding validation", () => {
      it("rejects invalid Base64URL characters such as '+', '/', whitespace, or symbols", () => {
        const invalidChars = [
          "abc+def",
          "abc/def",
          "abc def",
          "abc\ndef",
          "abc!def",
          "abc@def",
          "abc#def",
        ];

        for (const str of invalidChars) {
          expect(() => decodeNotificationCursor(str)).toThrow(BadRequestError);
        }
      });

      it("rejects padded Base64 strings containing '='", () => {
        expect(() => decodeNotificationCursor("YWJj=")).toThrow(BadRequestError);
        expect(() => decodeNotificationCursor("YWJj=")).toThrow("Invalid pagination cursor");
      });

      it("rejects non-canonical Base64URL encodings", () => {
        // "YR" decodes to 0x61, but re-encodes to canonical "YQ"
        expect(() => decodeNotificationCursor("YR")).toThrow(BadRequestError);
        expect(() => decodeNotificationCursor("YR")).toThrow("Invalid pagination cursor");

        // A single character Base64 string is non-canonical and cannot decode to complete bytes
        expect(() => decodeNotificationCursor("A")).toThrow(BadRequestError);
      });

      it("rejects inputs with malformed or invalid Base64URL lengths", () => {
        const invalidLengthInputs = ["AAA", "AAAAA"];
        for (const input of invalidLengthInputs) {
          expect(() => decodeNotificationCursor(input)).toThrow(BadRequestError);
          expect(() => decodeNotificationCursor(input)).toThrow("Invalid pagination cursor");
        }
      });
    });

    describe("JSON structure validation", () => {
      it("rejects malformed JSON", () => {
        const malformedJsonCursor = toBase64Url("{createdAt:invalid-json");
        expect(() => decodeNotificationCursor(malformedJsonCursor)).toThrow(BadRequestError);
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
          expect(() => decodeNotificationCursor(cursor)).toThrow(BadRequestError);
        }
      });

      it("rejects payloads missing required fields", () => {
        const missingCreatedAt = toBase64Url({ id: validId });
        const missingId = toBase64Url({ createdAt: validIsoString });

        expect(() => decodeNotificationCursor(missingCreatedAt)).toThrow(BadRequestError);
        expect(() => decodeNotificationCursor(missingId)).toThrow(BadRequestError);
      });

      it("rejects payloads with extra fields", () => {
        const extraField = toBase64Url({
          createdAt: validIsoString,
          id: validId,
          unexpected: "extra",
        });

        expect(() => decodeNotificationCursor(extraField)).toThrow(BadRequestError);
      });

      it("rejects payloads with wrong field names", () => {
        const wrongKeys = toBase64Url({
          timestamp: validIsoString,
          uuid: validId,
        });

        expect(() => decodeNotificationCursor(wrongKeys)).toThrow(BadRequestError);
      });

      it("rejects payloads with non-string field types", () => {
        const nonStringCreatedAt = toBase64Url({
          createdAt: 1729946096789,
          id: validId,
        });
        const nonStringId = toBase64Url({
          createdAt: validIsoString,
          id: 123456,
        });

        expect(() => decodeNotificationCursor(nonStringCreatedAt)).toThrow(BadRequestError);
        expect(() => decodeNotificationCursor(nonStringId)).toThrow(BadRequestError);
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
          expect(() => decodeNotificationCursor(cursor)).toThrow(BadRequestError);
        }
      });
    });

    describe("Timestamp validation", () => {
      it("rejects timestamps without millisecond precision", () => {
        const noMillis = "2026-10-26T12:34:56Z";
        const cursor = toBase64Url({ createdAt: noMillis, id: validId });
        expect(() => decodeNotificationCursor(cursor)).toThrow(BadRequestError);
      });

      it("rejects timestamps without UTC 'Z' timezone", () => {
        const withOffset = "2026-10-26T12:34:56.789+00:00";
        const cursor = toBase64Url({ createdAt: withOffset, id: validId });
        expect(() => decodeNotificationCursor(cursor)).toThrow(BadRequestError);
      });

      it("rejects malformed timestamp strings", () => {
        const malformed = [
          "not-a-date",
          "2026/10/26 12:34:56",
          "2026-10-26",
          "2026-13-26T12:34:56.789Z", // month 13
        ];

        for (const dateStr of malformed) {
          const cursor = toBase64Url({ createdAt: dateStr, id: validId });
          expect(() => decodeNotificationCursor(cursor)).toThrow(BadRequestError);
        }
      });

      it("rejects invalid or impossible calendar dates", () => {
        // February 30th does not exist
        const impossibleDate = "2026-02-30T12:34:56.789Z";
        const cursor = toBase64Url({ createdAt: impossibleDate, id: validId });
        expect(() => decodeNotificationCursor(cursor)).toThrow(BadRequestError);
      });
    });

    describe("Error behavior confirmation", () => {
      it("confirms malformed cursors throw the project's BadRequestError with message 'Invalid pagination cursor'", () => {
        const malformedSamples = [
          "",
          "bad_cursor",
          toBase64Url({ invalid: "payload" }),
        ];

        for (const sample of malformedSamples) {
          try {
            decodeNotificationCursor(sample);
            expect.fail("Expected decodeNotificationCursor to throw BadRequestError");
          } catch (err) {
            expect(err).toBeInstanceOf(BadRequestError);
            expect((err as BadRequestError).message).toBe("Invalid pagination cursor");
          }
        }
      });
    });
  });
});

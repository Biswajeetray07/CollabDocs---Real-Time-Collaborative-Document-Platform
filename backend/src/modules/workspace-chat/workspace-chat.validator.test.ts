import { describe, it, expect } from "vitest";
import {
  workspaceIdParamSchema,
  chatMessageParamsSchema,
  sendMessageSchema,
  advanceReadCursorSchema,
  getMessagesQuerySchema,
} from "./workspace-chat.validator.js";

const VALID_UUID_1 = "11111111-1111-4111-8111-111111111111";
const VALID_UUID_2 = "22222222-2222-4222-8222-222222222222";
const INVALID_UUID = "not-a-valid-uuid";

describe("Workspace Chat Validators", () => {
  // ─── workspaceIdParamSchema ───────────────────────────────────────────────

  describe("workspaceIdParamSchema", () => {
    it("accepts a valid workspaceId UUID", () => {
      const parsed = workspaceIdParamSchema.parse({
        workspaceId: VALID_UUID_1,
      });
      expect(parsed.workspaceId).toBe(VALID_UUID_1);
    });

    it("rejects an invalid workspaceId UUID", () => {
      const result = workspaceIdParamSchema.safeParse({
        workspaceId: INVALID_UUID,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Workspace ID must be a valid UUID");
      }
    });

    it("rejects missing workspaceId", () => {
      const result = workspaceIdParamSchema.safeParse({});
      expect(result.success).toBe(false);
    });

    it("rejects unexpected properties because schema is strict", () => {
      const result = workspaceIdParamSchema.safeParse({
        workspaceId: VALID_UUID_1,
        unexpected: "extra",
      });
      expect(result.success).toBe(false);
    });
  });

  // ─── chatMessageParamsSchema ──────────────────────────────────────────────

  describe("chatMessageParamsSchema", () => {
    it("accepts valid workspaceId and messageId UUIDs", () => {
      const parsed = chatMessageParamsSchema.parse({
        workspaceId: VALID_UUID_1,
        messageId: VALID_UUID_2,
      });
      expect(parsed.workspaceId).toBe(VALID_UUID_1);
      expect(parsed.messageId).toBe(VALID_UUID_2);
    });

    it("rejects invalid workspaceId UUID", () => {
      const result = chatMessageParamsSchema.safeParse({
        workspaceId: INVALID_UUID,
        messageId: VALID_UUID_2,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Workspace ID must be a valid UUID");
      }
    });

    it("rejects invalid messageId UUID", () => {
      const result = chatMessageParamsSchema.safeParse({
        workspaceId: VALID_UUID_1,
        messageId: INVALID_UUID,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Message ID must be a valid UUID");
      }
    });

    it("rejects missing workspaceId or messageId", () => {
      const missingWorkspace = chatMessageParamsSchema.safeParse({
        messageId: VALID_UUID_2,
      });
      expect(missingWorkspace.success).toBe(false);

      const missingMessage = chatMessageParamsSchema.safeParse({
        workspaceId: VALID_UUID_1,
      });
      expect(missingMessage.success).toBe(false);
    });

    it("rejects unexpected properties because schema is strict", () => {
      const result = chatMessageParamsSchema.safeParse({
        workspaceId: VALID_UUID_1,
        messageId: VALID_UUID_2,
        extraProperty: "bad",
      });
      expect(result.success).toBe(false);
    });
  });

  // ─── sendMessageSchema ────────────────────────────────────────────────────

  describe("sendMessageSchema", () => {
    it("accepts valid message content and defaults optional fields to undefined", () => {
      const parsed = sendMessageSchema.parse({
        content: "Hello team, let's review the specs.",
      });
      expect(parsed.content).toBe("Hello team, let's review the specs.");
      expect(parsed.documentId).toBeUndefined();
      expect(parsed.replyToMessageId).toBeUndefined();
    });

    it("trims surrounding whitespace from content", () => {
      const parsed = sendMessageSchema.parse({
        content: "   Trimmed chat message   ",
      });
      expect(parsed.content).toBe("Trimmed chat message");
    });

    it("rejects empty content", () => {
      const result = sendMessageSchema.safeParse({
        content: "",
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Message content cannot be empty");
      }
    });

    it("rejects whitespace-only content", () => {
      const result = sendMessageSchema.safeParse({
        content: "     \t\n   ",
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Message content cannot be empty");
      }
    });

    it("accepts content up to 5000 characters", () => {
      const maxLengthContent = "a".repeat(5000);
      const parsed = sendMessageSchema.parse({
        content: maxLengthContent,
      });
      expect(parsed.content.length).toBe(5000);
    });

    it("rejects content longer than 5000 characters", () => {
      const oversizedContent = "a".repeat(5001);
      const result = sendMessageSchema.safeParse({
        content: oversizedContent,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Message content cannot exceed 5000 characters");
      }
    });

    it("accepts optional documentId as valid UUID", () => {
      const parsed = sendMessageSchema.parse({
        content: "Check this document",
        documentId: VALID_UUID_1,
      });
      expect(parsed.documentId).toBe(VALID_UUID_1);
    });

    it("accepts optional replyToMessageId as valid UUID", () => {
      const parsed = sendMessageSchema.parse({
        content: "Replying to earlier message",
        replyToMessageId: VALID_UUID_2,
      });
      expect(parsed.replyToMessageId).toBe(VALID_UUID_2);
    });

    it("accepts null for optional documentId and replyToMessageId", () => {
      const parsed = sendMessageSchema.parse({
        content: "Valid message with null references",
        documentId: null,
        replyToMessageId: null,
      });
      expect(parsed.documentId).toBeNull();
      expect(parsed.replyToMessageId).toBeNull();
    });

    it("rejects malformed documentId UUID", () => {
      const result = sendMessageSchema.safeParse({
        content: "Message",
        documentId: INVALID_UUID,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Document ID must be a valid UUID");
      }
    });

    it("rejects malformed replyToMessageId UUID", () => {
      const result = sendMessageSchema.safeParse({
        content: "Message",
        replyToMessageId: INVALID_UUID,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Reply target message ID must be a valid UUID");
      }
    });

    it("rejects missing content property", () => {
      const result = sendMessageSchema.safeParse({});
      expect(result.success).toBe(false);
    });

    it("rejects unexpected properties because schema is strict", () => {
      const result = sendMessageSchema.safeParse({
        content: "Message",
        extraField: "not allowed",
      });
      expect(result.success).toBe(false);
    });
  });

  // ─── getMessagesQuerySchema ───────────────────────────────────────────────

  describe("getMessagesQuerySchema", () => {
    it("defaults limit to 30 when no parameters are provided", () => {
      const parsed = getMessagesQuerySchema.parse({});
      expect(parsed.limit).toBe(30);
      expect(parsed.cursor).toBeUndefined();
    });

    it("coerces string query parameters into numbers for limit", () => {
      const parsed = getMessagesQuerySchema.parse({
        limit: "25",
      });
      expect(parsed.limit).toBe(25);
    });

    it("accepts valid numeric limits between 1 and 50", () => {
      expect(getMessagesQuerySchema.parse({ limit: 1 }).limit).toBe(1);
      expect(getMessagesQuerySchema.parse({ limit: 25 }).limit).toBe(25);
      expect(getMessagesQuerySchema.parse({ limit: 50 }).limit).toBe(50);
    });

    it("rejects limit below 1", () => {
      const zeroResult = getMessagesQuerySchema.safeParse({ limit: 0 });
      expect(zeroResult.success).toBe(false);
      if (!zeroResult.success) {
        expect(zeroResult.error.issues[0].message).toBe("Limit must be at least 1");
      }

      const negativeResult = getMessagesQuerySchema.safeParse({ limit: -5 });
      expect(negativeResult.success).toBe(false);
      if (!negativeResult.success) {
        expect(negativeResult.error.issues[0].message).toBe("Limit must be at least 1");
      }
    });

    it("rejects limit exceeding 50", () => {
      const result = getMessagesQuerySchema.safeParse({ limit: 51 });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Limit cannot exceed 50");
      }
    });

    it("rejects non-integer / floating-point limits", () => {
      const floatResult = getMessagesQuerySchema.safeParse({ limit: 25.5 });
      expect(floatResult.success).toBe(false);
      if (!floatResult.success) {
        expect(floatResult.error.issues[0].message).toBe("Limit must be an integer");
      }

      const floatStringResult = getMessagesQuerySchema.safeParse({ limit: "10.2" });
      expect(floatStringResult.success).toBe(false);
    });

    it("rejects non-numeric limit strings", () => {
      const result = getMessagesQuerySchema.safeParse({ limit: "invalid-number" });
      expect(result.success).toBe(false);
    });

    it("accepts optional cursor string", () => {
      const sampleCursor = "eyJjcmVhdGVkQXQiOiIyMDI2LTEwLTMxVDE4OjAwOjAwLjEyM1oiLCJpZCI6IjEyM2U0NTY3LWU4OWItMTJkMy1hNDU2LTQyNjYxNDE3NDAwMCJ9";
      const parsed = getMessagesQuerySchema.parse({
        cursor: sampleCursor,
      });
      expect(parsed.cursor).toBe(sampleCursor);
      expect(parsed.limit).toBe(30);
    });

    it("strips unexpected query properties (non-strict schema)", () => {
      const parsed = getMessagesQuerySchema.parse({
        limit: 15,
        unexpectedParam: "ignored",
      }) as Record<string, unknown>;

      expect(parsed.limit).toBe(15);
      expect(parsed.unexpectedParam).toBeUndefined();
    });
  });

  // ─── advanceReadCursorSchema ──────────────────────────────────────────────

  describe("advanceReadCursorSchema", () => {
    it("accepts a valid messageId UUID", () => {
      const parsed = advanceReadCursorSchema.parse({
        messageId: VALID_UUID_1,
      });
      expect(parsed.messageId).toBe(VALID_UUID_1);
    });

    it("rejects malformed messageId UUID", () => {
      const result = advanceReadCursorSchema.safeParse({
        messageId: INVALID_UUID,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0].message).toBe("Message ID must be a valid UUID");
      }
    });

    it("rejects missing messageId", () => {
      const result = advanceReadCursorSchema.safeParse({});
      expect(result.success).toBe(false);
    });

    it("rejects unexpected properties because schema is strict", () => {
      const result = advanceReadCursorSchema.safeParse({
        messageId: VALID_UUID_1,
        extraProperty: "forbidden",
      });
      expect(result.success).toBe(false);
    });
  });
});


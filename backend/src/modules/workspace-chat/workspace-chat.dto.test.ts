import { describe, expect, it } from "vitest";
import {
  DELETED_MESSAGE_PLACEHOLDER,
  toChatMessageDTO,
  toChatMessageListDTO,
  type RawChatMessageWithRelations,
} from "./workspace-chat.dto.js";

const CHAT_ID = "c0000000-0000-4000-8000-000000000001";
const MESSAGE_ID = "m0000000-0000-4000-8000-000000000001";
const PARENT_ID = "m0000000-0000-4000-8000-000000000002";
const SENDER_ID = "u0000000-0000-4000-8000-000000000001";
const PARENT_SENDER_ID = "u0000000-0000-4000-8000-000000000002";
const DOCUMENT_ID = "d0000000-0000-4000-8000-000000000001";
const CREATED_AT = new Date("2026-11-20T10:00:00.000Z");
const DELETED_AT = new Date("2026-11-20T10:05:00.000Z");

const LIVE_PARENT = {
  id: PARENT_ID,
  content: "Original question",
  deletedAt: null,
  sender: { id: PARENT_SENDER_ID, name: "Parent Sender" },
};

/** A message that links a document and replies to a live parent. */
function makeRaw(overrides: Partial<RawChatMessageWithRelations> = {}): RawChatMessageWithRelations {
  return {
    id: MESSAGE_ID,
    chatId: CHAT_ID,
    senderId: SENDER_ID,
    content: "See the roadmap doc",
    documentId: DOCUMENT_ID,
    replyToMessageId: PARENT_ID,
    deletedAt: null,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    sender: { id: SENDER_ID, name: "Sender" },
    document: { id: DOCUMENT_ID, name: "Q4 Roadmap" },
    replyToMessage: LIVE_PARENT,
    ...overrides,
  };
}

/** As stored after soft delete: content blanked, references still present (API-05). */
function makeDeletedRaw(): RawChatMessageWithRelations {
  return makeRaw({ content: "", deletedAt: DELETED_AT, updatedAt: DELETED_AT });
}

describe("toChatMessageDTO — deleted messages expose no references (API-05)", () => {
  it("masks content and nulls document and replyTo for a deleted message", () => {
    const dto = toChatMessageDTO(makeDeletedRaw());

    expect(dto.content).toBe(DELETED_MESSAGE_PLACEHOLDER);
    expect(dto.document).toBeNull();
    expect(dto.replyTo).toBeNull();
  });

  it("does not leak the document name or the parent's content anywhere in the payload", () => {
    const serialized = JSON.stringify(toChatMessageDTO(makeDeletedRaw()));

    expect(serialized).not.toContain("Q4 Roadmap");
    expect(serialized).not.toContain(DOCUMENT_ID);
    expect(serialized).not.toContain("Original question");
    expect(serialized).not.toContain(PARENT_ID);
  });

  it("keeps the deletion metadata, sender and response shape", () => {
    const dto = toChatMessageDTO(makeDeletedRaw());

    expect(dto).toEqual({
      id: MESSAGE_ID,
      chatId: CHAT_ID,
      sender: { id: SENDER_ID, name: "Sender" },
      content: DELETED_MESSAGE_PLACEHOLDER,
      isDeleted: true,
      deletedAt: DELETED_AT,
      document: null,
      replyTo: null,
      createdAt: CREATED_AT,
      updatedAt: DELETED_AT,
    });
  });

  it("applies the same masking through toChatMessageListDTO", () => {
    const [deleted, live] = toChatMessageListDTO([makeDeletedRaw(), makeRaw()]);

    expect(deleted!.document).toBeNull();
    expect(deleted!.replyTo).toBeNull();
    expect(live!.document).toEqual({ id: DOCUMENT_ID, name: "Q4 Roadmap" });
  });
});

describe("toChatMessageDTO — live messages are unchanged", () => {
  it("keeps the document reference and the reply preview", () => {
    const dto = toChatMessageDTO(makeRaw());

    expect(dto.isDeleted).toBe(false);
    expect(dto.deletedAt).toBeNull();
    expect(dto.content).toBe("See the roadmap doc");
    expect(dto.document).toEqual({ id: DOCUMENT_ID, name: "Q4 Roadmap" });
    expect(dto.replyTo).toEqual({
      id: PARENT_ID,
      content: "Original question",
      isDeleted: false,
      sender: { id: PARENT_SENDER_ID, name: "Parent Sender" },
    });
  });

  it("still masks the preview when a live message replies to a deleted parent", () => {
    const dto = toChatMessageDTO(
      makeRaw({
        replyToMessage: { ...LIVE_PARENT, content: "", deletedAt: DELETED_AT },
      }),
    );

    expect(dto.replyTo).toEqual({
      id: PARENT_ID,
      content: DELETED_MESSAGE_PLACEHOLDER,
      isDeleted: true,
      sender: { id: PARENT_SENDER_ID, name: "Parent Sender" },
    });
  });

  it("returns null references when a live message has none", () => {
    const dto = toChatMessageDTO(
      makeRaw({ documentId: null, document: null, replyToMessageId: null, replyToMessage: null }),
    );

    expect(dto.document).toBeNull();
    expect(dto.replyTo).toBeNull();
  });
});

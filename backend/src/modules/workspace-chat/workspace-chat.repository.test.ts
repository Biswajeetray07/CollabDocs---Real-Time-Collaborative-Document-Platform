import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  WorkspaceChatRepository,
  type CreateMessageData,
  type ListMessagesOptions,
  type AdvanceReadCursorData,
} from "./workspace-chat.repository.js";
import {
  CHAT_MESSAGE_SELECT_PRISMA,
  type RawChatMessageWithRelations,
} from "./workspace-chat.dto.js";
import type {
  WorkspaceChat,
  WorkspaceChatReadState,
  Prisma,
} from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";

// ─── Mock Prisma Global Client ───────────────────────────────────────────────

const fakeTxClient = {
  _isFakeTx: true,
  workspaceChat: {
    findUnique: vi.fn(),
    createMany: vi.fn(),
  },
  workspaceChatMessage: {
    create: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
    count: vi.fn(),
  },
  workspaceChatReadState: {
    findUnique: vi.fn(),
    upsert: vi.fn(),
    updateMany: vi.fn(),
  },
};

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    workspaceChat: {
      findUnique: vi.fn(),
      createMany: vi.fn(),
    },
    workspaceChatMessage: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findMany: vi.fn(),
      updateMany: vi.fn(),
      count: vi.fn(),
    },
    workspaceChatReadState: {
      findUnique: vi.fn(),
      upsert: vi.fn(),
      updateMany: vi.fn(),
    },
    $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => cb(fakeTxClient)),
  },
}));

// ─── Test Constants & Fixtures ───────────────────────────────────────────────

const CHAT_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "00000000-0000-4000-8000-000000000002";
const USER_ID_1 = "00000000-0000-4000-8000-000000000003";
const USER_ID_2 = "00000000-0000-4000-8000-000000000004";
const DOC_ID = "00000000-0000-4000-8000-000000000005";
const MSG_ID_1 = "00000000-0000-4000-8000-000000000010";
const MSG_ID_2 = "00000000-0000-4000-8000-000000000020";
const MSG_ID_3 = "00000000-0000-4000-8000-000000000030";

const DATE_T1 = new Date("2026-10-31T18:00:00.000Z");
const DATE_T2 = new Date("2026-10-31T18:05:00.000Z");
const DATE_T3 = new Date("2026-10-31T18:10:00.000Z");

function makeWorkspaceChat(overrides: Partial<WorkspaceChat> = {}): WorkspaceChat {
  return {
    id: CHAT_ID,
    workspaceId: WORKSPACE_ID,
    createdAt: DATE_T1,
    updatedAt: DATE_T1,
    ...overrides,
  };
}

function makeRawChatMessage(
  overrides: Partial<RawChatMessageWithRelations> = {},
): RawChatMessageWithRelations {
  return {
    id: MSG_ID_1,
    chatId: CHAT_ID,
    senderId: USER_ID_1,
    content: "Test chat message",
    documentId: null,
    replyToMessageId: null,
    deletedAt: null,
    createdAt: DATE_T1,
    updatedAt: DATE_T1,
    sender: {
      id: USER_ID_1,
      name: "Alice Sender",
    },
    document: null,
    replyToMessage: null,
    ...overrides,
  };
}

function makeReadState(
  overrides: Partial<WorkspaceChatReadState> = {},
): WorkspaceChatReadState {
  return {
    id: "read-state-1",
    chatId: CHAT_ID,
    userId: USER_ID_1,
    lastReadMessageId: MSG_ID_1,
    lastReadAt: DATE_T1,
    createdAt: DATE_T1,
    updatedAt: DATE_T1,
    ...overrides,
  };
}

// ─── Test Suite ──────────────────────────────────────────────────────────────

describe("WorkspaceChatRepository", () => {
  let repository: WorkspaceChatRepository;
  let mockClient: {
    workspaceChat: {
      findUnique: ReturnType<typeof vi.fn>;
      createMany: ReturnType<typeof vi.fn>;
    };
    workspaceChatMessage: {
      create: ReturnType<typeof vi.fn>;
      findFirst: ReturnType<typeof vi.fn>;
      findMany: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
      count: ReturnType<typeof vi.fn>;
    };
    workspaceChatReadState: {
      findUnique: ReturnType<typeof vi.fn>;
      upsert: ReturnType<typeof vi.fn>;
      updateMany: ReturnType<typeof vi.fn>;
    };
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockClient = {
      workspaceChat: {
        findUnique: vi.fn(),
        createMany: vi.fn(),
      },
      workspaceChatMessage: {
        create: vi.fn(),
        findFirst: vi.fn(),
        findMany: vi.fn(),
        updateMany: vi.fn(),
        count: vi.fn(),
      },
      workspaceChatReadState: {
        findUnique: vi.fn(),
        upsert: vi.fn(),
        updateMany: vi.fn(),
      },
    };
    repository = new WorkspaceChatRepository();
  });

  // ===========================================================================
  // A. findChatByWorkspaceId()
  // ===========================================================================

  describe("findChatByWorkspaceId()", () => {
    it("returns the chat when found using the supplied client", async () => {
      const mockChat = makeWorkspaceChat();
      mockClient.workspaceChat.findUnique.mockResolvedValueOnce(mockChat);

      const result = await repository.findChatByWorkspaceId(WORKSPACE_ID, mockClient as any);

      expect(result).toEqual(mockChat);
      expect(mockClient.workspaceChat.findUnique).toHaveBeenCalledTimes(1);
      expect(mockClient.workspaceChat.findUnique).toHaveBeenCalledWith({
        where: { workspaceId: WORKSPACE_ID },
      });
    });

    it("returns null when no chat room exists for workspace", async () => {
      mockClient.workspaceChat.findUnique.mockResolvedValueOnce(null);

      const result = await repository.findChatByWorkspaceId(WORKSPACE_ID, mockClient as any);

      expect(result).toBeNull();
      expect(mockClient.workspaceChat.findUnique).toHaveBeenCalledWith({
        where: { workspaceId: WORKSPACE_ID },
      });
    });

    it("defaults to the global prisma client when no client is passed", async () => {
      const mockChat = makeWorkspaceChat();
      vi.mocked(prisma.workspaceChat.findUnique).mockResolvedValueOnce(mockChat as any);

      const result = await repository.findChatByWorkspaceId(WORKSPACE_ID);

      expect(result).toEqual(mockChat);
      expect(prisma.workspaceChat.findUnique).toHaveBeenCalledWith({
        where: { workspaceId: WORKSPACE_ID },
      });
    });
  });

  // ===========================================================================
  // B. getOrCreateChat()
  // ===========================================================================

  describe("getOrCreateChat()", () => {
    it("creates chat with skipDuplicates: true and retrieves it via findChatByWorkspaceId", async () => {
      const mockChat = makeWorkspaceChat();
      mockClient.workspaceChat.createMany.mockResolvedValueOnce({ count: 1 });
      mockClient.workspaceChat.findUnique.mockResolvedValueOnce(mockChat);

      const result = await repository.getOrCreateChat(WORKSPACE_ID, mockClient as any);

      expect(result).toEqual(mockChat);
      expect(mockClient.workspaceChat.createMany).toHaveBeenCalledWith({
        data: { workspaceId: WORKSPACE_ID },
        skipDuplicates: true,
      });
      expect(mockClient.workspaceChat.findUnique).toHaveBeenCalledWith({
        where: { workspaceId: WORKSPACE_ID },
      });
    });

    it("handles concurrent creation safely: duplicate skipped (count: 0) and returns existing chat", async () => {
      const existingChat = makeWorkspaceChat();
      // Concurrent insert skipped by PostgreSQL ON CONFLICT DO NOTHING
      mockClient.workspaceChat.createMany.mockResolvedValueOnce({ count: 0 });
      mockClient.workspaceChat.findUnique.mockResolvedValueOnce(existingChat);

      const result = await repository.getOrCreateChat(WORKSPACE_ID, mockClient as any);

      expect(result).toEqual(existingChat);
      expect(mockClient.workspaceChat.createMany).toHaveBeenCalledWith({
        data: { workspaceId: WORKSPACE_ID },
        skipDuplicates: true,
      });
      expect(mockClient.workspaceChat.findUnique).toHaveBeenCalledWith({
        where: { workspaceId: WORKSPACE_ID },
      });
    });

    it("handles two concurrent getOrCreateChat calls via Promise.all: both resolve with the same chat", async () => {
      const sharedChat = makeWorkspaceChat();
      // First concurrent call inserts successfully ({ count: 1 }); second concurrent call skips duplicate ({ count: 0 })
      mockClient.workspaceChat.createMany
        .mockResolvedValueOnce({ count: 1 })
        .mockResolvedValueOnce({ count: 0 });
      // Both findUnique queries return the same authoritative chat record
      mockClient.workspaceChat.findUnique
        .mockResolvedValueOnce(sharedChat)
        .mockResolvedValueOnce(sharedChat);

      const [chat1, chat2] = await Promise.all([
        repository.getOrCreateChat(WORKSPACE_ID, mockClient as any),
        repository.getOrCreateChat(WORKSPACE_ID, mockClient as any),
      ]);

      expect(chat1).toEqual(sharedChat);
      expect(chat2).toEqual(sharedChat);
      expect(mockClient.workspaceChat.createMany).toHaveBeenCalledTimes(2);
      expect(mockClient.workspaceChat.createMany).toHaveBeenNthCalledWith(1, {
        data: { workspaceId: WORKSPACE_ID },
        skipDuplicates: true,
      });
      expect(mockClient.workspaceChat.createMany).toHaveBeenNthCalledWith(2, {
        data: { workspaceId: WORKSPACE_ID },
        skipDuplicates: true,
      });
      expect(mockClient.workspaceChat.findUnique).toHaveBeenCalledTimes(2);
    });

    it("throws an error if the chat cannot be found after creation attempt", async () => {
      mockClient.workspaceChat.createMany.mockResolvedValueOnce({ count: 1 });
      mockClient.workspaceChat.findUnique.mockResolvedValueOnce(null);

      await expect(
        repository.getOrCreateChat(WORKSPACE_ID, mockClient as any),
      ).rejects.toThrow(`Failed to retrieve or create workspace chat for workspace ${WORKSPACE_ID}`);
    });

    it("defaults to the global prisma client when no client is passed", async () => {
      const mockChat = makeWorkspaceChat();
      vi.mocked(prisma.workspaceChat.createMany).mockResolvedValueOnce({ count: 1 } as any);
      vi.mocked(prisma.workspaceChat.findUnique).mockResolvedValueOnce(mockChat as any);

      const result = await repository.getOrCreateChat(WORKSPACE_ID);

      expect(result).toEqual(mockChat);
      expect(prisma.workspaceChat.createMany).toHaveBeenCalledWith({
        data: { workspaceId: WORKSPACE_ID },
        skipDuplicates: true,
      });
      expect(prisma.workspaceChat.findUnique).toHaveBeenCalledWith({
        where: { workspaceId: WORKSPACE_ID },
      });
    });
  });

  // ===========================================================================
  // C. createMessage()
  // ===========================================================================

  describe("createMessage()", () => {
    it("persists message data using CHAT_MESSAGE_SELECT_PRISMA and returns created record", async () => {
      const createData: CreateMessageData = {
        chatId: CHAT_ID,
        senderId: USER_ID_1,
        content: "New chat message",
        documentId: DOC_ID,
        replyToMessageId: MSG_ID_2,
      };

      const createdRecord = makeRawChatMessage({
        content: createData.content,
        documentId: DOC_ID,
        replyToMessageId: MSG_ID_2,
      });
      mockClient.workspaceChatMessage.create.mockResolvedValueOnce(createdRecord);

      const result = await repository.createMessage(createData, mockClient as any);

      expect(result).toEqual(createdRecord);
      expect(mockClient.workspaceChatMessage.create).toHaveBeenCalledWith({
        data: {
          chatId: CHAT_ID,
          senderId: USER_ID_1,
          content: "New chat message",
          documentId: DOC_ID,
          replyToMessageId: MSG_ID_2,
        },
        select: CHAT_MESSAGE_SELECT_PRISMA,
      });
    });

    it("normalizes undefined documentId and replyToMessageId to null", async () => {
      const createData: CreateMessageData = {
        chatId: CHAT_ID,
        senderId: USER_ID_1,
        content: "Message without attachments or replies",
      };

      const createdRecord = makeRawChatMessage({
        content: createData.content,
        documentId: null,
        replyToMessageId: null,
      });
      mockClient.workspaceChatMessage.create.mockResolvedValueOnce(createdRecord);

      const result = await repository.createMessage(createData, mockClient as any);

      expect(result).toEqual(createdRecord);
      expect(mockClient.workspaceChatMessage.create).toHaveBeenCalledWith({
        data: {
          chatId: CHAT_ID,
          senderId: USER_ID_1,
          content: "Message without attachments or replies",
          documentId: null,
          replyToMessageId: null,
        },
        select: CHAT_MESSAGE_SELECT_PRISMA,
      });
    });

    it("defaults to global prisma client when no client is passed", async () => {
      const createData: CreateMessageData = {
        chatId: CHAT_ID,
        senderId: USER_ID_1,
        content: "Default client test",
      };
      const createdRecord = makeRawChatMessage();
      vi.mocked(prisma.workspaceChatMessage.create).mockResolvedValueOnce(createdRecord as any);

      const result = await repository.createMessage(createData);

      expect(result).toEqual(createdRecord);
      expect(prisma.workspaceChatMessage.create).toHaveBeenCalledWith({
        data: {
          chatId: CHAT_ID,
          senderId: USER_ID_1,
          content: "Default client test",
          documentId: null,
          replyToMessageId: null,
        },
        select: CHAT_MESSAGE_SELECT_PRISMA,
      });
    });
  });

  // ===========================================================================
  // D. findMessageById()
  // ===========================================================================

  describe("findMessageById()", () => {
    it("finds message scoped strictly to chatId and messageId with projection", async () => {
      const mockMessage = makeRawChatMessage({ id: MSG_ID_1, chatId: CHAT_ID });
      mockClient.workspaceChatMessage.findFirst.mockResolvedValueOnce(mockMessage);

      const result = await repository.findMessageById(CHAT_ID, MSG_ID_1, mockClient as any);

      expect(result).toEqual(mockMessage);
      expect(mockClient.workspaceChatMessage.findFirst).toHaveBeenCalledWith({
        where: {
          id: MSG_ID_1,
          chatId: CHAT_ID,
        },
        select: CHAT_MESSAGE_SELECT_PRISMA,
      });
    });

    it("returns null when message does not exist or belongs to another chat", async () => {
      mockClient.workspaceChatMessage.findFirst.mockResolvedValueOnce(null);

      const result = await repository.findMessageById(CHAT_ID, "non-existent-id", mockClient as any);

      expect(result).toBeNull();
      expect(mockClient.workspaceChatMessage.findFirst).toHaveBeenCalledWith({
        where: {
          id: "non-existent-id",
          chatId: CHAT_ID,
        },
        select: CHAT_MESSAGE_SELECT_PRISMA,
      });
    });

    it("defaults to global prisma client when no client is passed", async () => {
      const mockMessage = makeRawChatMessage();
      vi.mocked(prisma.workspaceChatMessage.findFirst).mockResolvedValueOnce(mockMessage as any);

      const result = await repository.findMessageById(CHAT_ID, MSG_ID_1);

      expect(result).toEqual(mockMessage);
      expect(prisma.workspaceChatMessage.findFirst).toHaveBeenCalledWith({
        where: {
          id: MSG_ID_1,
          chatId: CHAT_ID,
        },
        select: CHAT_MESSAGE_SELECT_PRISMA,
      });
    });
  });

  // ===========================================================================
  // E. findMessages()
  // ===========================================================================

  describe("findMessages()", () => {
    it("queries database in descending order and reverses page to chronological ascending order for display", async () => {
      // Database returns records in descending order (newest first)
      const msgNewer = makeRawChatMessage({ id: MSG_ID_2, createdAt: DATE_T2 });
      const msgOlder = makeRawChatMessage({ id: MSG_ID_1, createdAt: DATE_T1 });
      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([msgNewer, msgOlder]);

      const result = await repository.findMessages(CHAT_ID, {}, mockClient as any);

      // Returned items should be inverted to chronological order: msgOlder, msgNewer
      expect(result.items).toEqual([msgOlder, msgNewer]);
      expect(result.hasMore).toBe(false);
      expect(result.nextCursor).toBeNull();

      expect(mockClient.workspaceChatMessage.findMany).toHaveBeenCalledWith({
        where: { chatId: CHAT_ID },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 31, // default limit 30 + 1
        select: CHAT_MESSAGE_SELECT_PRISMA,
      });
    });

    it("applies default page size of 30 (takes 31)", async () => {
      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([]);

      await repository.findMessages(CHAT_ID, {}, mockClient as any);

      expect(mockClient.workspaceChatMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 31 }),
      );
    });

    it("applies custom limit (e.g. limit: 10 takes 11)", async () => {
      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([]);

      await repository.findMessages(CHAT_ID, { limit: 10 }, mockClient as any);

      expect(mockClient.workspaceChatMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 11 }),
      );
    });

    it("enforces page size lower bound: limit < 1 is clamped to 1 (takes 2)", async () => {
      mockClient.workspaceChatMessage.findMany.mockResolvedValue([]);

      await repository.findMessages(CHAT_ID, { limit: 0 }, mockClient as any);
      expect(mockClient.workspaceChatMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 2 }),
      );

      await repository.findMessages(CHAT_ID, { limit: -10 }, mockClient as any);
      expect(mockClient.workspaceChatMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 2 }),
      );
    });

    it("enforces page size upper bound: limit > 50 is clamped to 50 (takes 51)", async () => {
      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([]);

      await repository.findMessages(CHAT_ID, { limit: 100 }, mockClient as any);

      expect(mockClient.workspaceChatMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 51 }),
      );
    });

    it("enforces integer limit: truncates non-integer / floating-point limits", async () => {
      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([]);

      await repository.findMessages(CHAT_ID, { limit: 15.8 }, mockClient as any);

      expect(mockClient.workspaceChatMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 16 }), // Math.trunc(15.8) = 15 -> take 16
      );
    });

    it("defaults to 30 when limit is NaN or non-finite", async () => {
      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([]);

      await repository.findMessages(CHAT_ID, { limit: NaN }, mockClient as any);

      expect(mockClient.workspaceChatMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 31 }),
      );
    });

    it("detects hasMore: true when limit + 1 records are returned and establishes nextCursor from oldest message in slice", async () => {
      // Request limit: 2 -> fetches take: 3
      // Database returns 3 records descending: T3, T2, T1
      const msg3 = makeRawChatMessage({ id: MSG_ID_3, createdAt: DATE_T3 });
      const msg2 = makeRawChatMessage({ id: MSG_ID_2, createdAt: DATE_T2 });
      const msg1 = makeRawChatMessage({ id: MSG_ID_1, createdAt: DATE_T1 });

      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([msg3, msg2, msg1]);

      const result = await repository.findMessages(CHAT_ID, { limit: 2 }, mockClient as any);

      expect(result.hasMore).toBe(true);
      // Extra record msg1 is excluded from items; items are sliced to 2 and reversed (msg2, msg3)
      expect(result.items).toHaveLength(2);
      expect(result.items).toEqual([msg2, msg3]);

      // nextCursor must point to msg2 (the oldest record in the page of 2 items)
      expect(result.nextCursor).toEqual({
        createdAt: DATE_T2,
        id: MSG_ID_2,
      });
    });

    it("returns hasMore: false and nextCursor: null when record count does not exceed limit", async () => {
      const msg2 = makeRawChatMessage({ id: MSG_ID_2, createdAt: DATE_T2 });
      const msg1 = makeRawChatMessage({ id: MSG_ID_1, createdAt: DATE_T1 });

      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([msg2, msg1]);

      const result = await repository.findMessages(CHAT_ID, { limit: 2 }, mockClient as any);

      expect(result.hasMore).toBe(false);
      expect(result.items).toHaveLength(2);
      expect(result.nextCursor).toBeNull();
    });

    it("returns empty items, hasMore: false, and nextCursor: null when no messages match", async () => {
      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([]);

      const result = await repository.findMessages(CHAT_ID, { limit: 10 }, mockClient as any);

      expect(result.items).toEqual([]);
      expect(result.hasMore).toBe(false);
      expect(result.nextCursor).toBeNull();
    });

    it("applies composite cursor predicate (createdAt < cursor.createdAt OR (createdAt == cursor.createdAt AND id < cursor.id))", async () => {
      const cursor = {
        createdAt: DATE_T2,
        id: MSG_ID_2,
      };

      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([]);

      await repository.findMessages(CHAT_ID, { cursor }, mockClient as any);

      expect(mockClient.workspaceChatMessage.findMany).toHaveBeenCalledWith({
        where: {
          chatId: CHAT_ID,
          OR: [
            { createdAt: { lt: DATE_T2 } },
            {
              createdAt: DATE_T2,
              id: { lt: MSG_ID_2 },
            },
          ],
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 31,
        select: CHAT_MESSAGE_SELECT_PRISMA,
      });
    });

    it("resolves tie-breaker correctly when multiple messages share the same createdAt", async () => {
      // Two messages at identical timestamp DATE_T2, with different IDs
      const cursor = {
        createdAt: DATE_T2,
        id: MSG_ID_2,
      };

      mockClient.workspaceChatMessage.findMany.mockResolvedValueOnce([]);

      await repository.findMessages(CHAT_ID, { cursor, limit: 10 }, mockClient as any);

      expect(mockClient.workspaceChatMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            chatId: CHAT_ID,
            OR: [
              { createdAt: { lt: DATE_T2 } },
              {
                createdAt: DATE_T2,
                id: { lt: MSG_ID_2 },
              },
            ],
          },
        }),
      );
    });

    it("defaults to global prisma client when no client is passed", async () => {
      vi.mocked(prisma.workspaceChatMessage.findMany).mockResolvedValueOnce([]);

      const result = await repository.findMessages(CHAT_ID, {});

      expect(result.items).toEqual([]);
      expect(prisma.workspaceChatMessage.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { chatId: CHAT_ID },
          take: 31,
        }),
      );
    });
  });

  // ===========================================================================
  // F. softDeleteMessage()
  // ===========================================================================

  describe("softDeleteMessage()", () => {
    it("newly deletes an active message: sets content to '' and sets deletedAt", async () => {
      // 1. updateMany succeeds (affects 1 row)
      mockClient.workspaceChatMessage.updateMany.mockResolvedValueOnce({ count: 1 });
      // 2. findFirst returns updated message
      const deletedRecord = makeRawChatMessage({
        id: MSG_ID_1,
        chatId: CHAT_ID,
        content: "",
        deletedAt: new Date("2026-10-31T18:20:00.000Z"),
      });
      mockClient.workspaceChatMessage.findFirst.mockResolvedValueOnce(deletedRecord);

      const result = await repository.softDeleteMessage(CHAT_ID, MSG_ID_1, mockClient as any);

      expect(result).toEqual({
        status: "NEWLY_DELETED",
        message: deletedRecord,
      });

      expect(mockClient.workspaceChatMessage.updateMany).toHaveBeenCalledWith({
        where: {
          id: MSG_ID_1,
          chatId: CHAT_ID,
          deletedAt: null,
        },
        data: {
          deletedAt: expect.any(Date),
          content: "",
        },
      });

      expect(mockClient.workspaceChatMessage.findFirst).toHaveBeenCalledWith({
        where: {
          id: MSG_ID_1,
          chatId: CHAT_ID,
        },
        select: CHAT_MESSAGE_SELECT_PRISMA,
      });
    });

    it("handles idempotent deletion: already-deleted message returns ALREADY_DELETED without modifying original deletedAt", async () => {
      // 1. updateMany affects 0 rows because the condition `deletedAt: null` excludes already-deleted messages
      mockClient.workspaceChatMessage.updateMany.mockResolvedValueOnce({ count: 0 });
      // 2. findFirst returns existing soft-deleted message
      const alreadyDeletedRecord = makeRawChatMessage({
        id: MSG_ID_1,
        chatId: CHAT_ID,
        content: "",
        deletedAt: DATE_T1, // original timestamp preserved
      });
      mockClient.workspaceChatMessage.findFirst.mockResolvedValueOnce(alreadyDeletedRecord);

      const result = await repository.softDeleteMessage(CHAT_ID, MSG_ID_1, mockClient as any);

      // Verify updateMany is scoped by both chatId and messageId, and strictly includes deletedAt: null
      expect(mockClient.workspaceChatMessage.updateMany).toHaveBeenCalledWith({
        where: {
          id: MSG_ID_1,
          chatId: CHAT_ID,
          deletedAt: null,
        },
        data: {
          deletedAt: expect.any(Date),
          content: "",
        },
      });

      // Verify the returned result has ALREADY_DELETED status and holds the message
      expect(result).toEqual({
        status: "ALREADY_DELETED",
        message: alreadyDeletedRecord,
      });

      // Verify the existing message is returned with its original deletedAt preserved
      // (no operation overwrote the timestamp because updateMany excluded already-deleted records)
      if (result.status === "ALREADY_DELETED") {
        expect(result.message.deletedAt).toBe(DATE_T1);
      }
    });

    it("returns NOT_FOUND if message does not exist or belongs to another chat", async () => {
      mockClient.workspaceChatMessage.updateMany.mockResolvedValueOnce({ count: 0 });
      mockClient.workspaceChatMessage.findFirst.mockResolvedValueOnce(null);

      const result = await repository.softDeleteMessage(CHAT_ID, "missing-msg-id", mockClient as any);

      expect(result).toEqual({ status: "NOT_FOUND" });
    });

    it("scopes all operations strictly to both chatId and messageId", async () => {
      mockClient.workspaceChatMessage.updateMany.mockResolvedValueOnce({ count: 1 });
      mockClient.workspaceChatMessage.findFirst.mockResolvedValueOnce(makeRawChatMessage());

      await repository.softDeleteMessage(CHAT_ID, MSG_ID_1, mockClient as any);

      expect(mockClient.workspaceChatMessage.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: MSG_ID_1,
            chatId: CHAT_ID,
          }),
        }),
      );
      expect(mockClient.workspaceChatMessage.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: MSG_ID_1,
            chatId: CHAT_ID,
          },
        }),
      );
    });

    it("defaults to global prisma client when no client is passed", async () => {
      vi.mocked(prisma.workspaceChatMessage.updateMany).mockResolvedValueOnce({ count: 1 } as any);
      const deletedRecord = makeRawChatMessage({ content: "", deletedAt: new Date() });
      vi.mocked(prisma.workspaceChatMessage.findFirst).mockResolvedValueOnce(deletedRecord as any);

      const result = await repository.softDeleteMessage(CHAT_ID, MSG_ID_1);

      expect(result.status).toBe("NEWLY_DELETED");
      expect(prisma.workspaceChatMessage.updateMany).toHaveBeenCalledWith({
        where: {
          id: MSG_ID_1,
          chatId: CHAT_ID,
          deletedAt: null,
        },
        data: {
          deletedAt: expect.any(Date),
          content: "",
        },
      });
    });
  });

  // ===========================================================================
  // G. findReadState()
  // ===========================================================================

  describe("findReadState()", () => {
    it("returns the user's read state when found by composite key (chatId_userId)", async () => {
      const mockState = makeReadState();
      mockClient.workspaceChatReadState.findUnique.mockResolvedValueOnce(mockState);

      const result = await repository.findReadState(CHAT_ID, USER_ID_1, mockClient as any);

      expect(result).toEqual(mockState);
      expect(mockClient.workspaceChatReadState.findUnique).toHaveBeenCalledWith({
        where: {
          chatId_userId: {
            chatId: CHAT_ID,
            userId: USER_ID_1,
          },
        },
      });
    });

    it("returns null when no read state exists for user in chat", async () => {
      mockClient.workspaceChatReadState.findUnique.mockResolvedValueOnce(null);

      const result = await repository.findReadState(CHAT_ID, USER_ID_1, mockClient as any);

      expect(result).toBeNull();
      expect(mockClient.workspaceChatReadState.findUnique).toHaveBeenCalledWith({
        where: {
          chatId_userId: {
            chatId: CHAT_ID,
            userId: USER_ID_1,
          },
        },
      });
    });

    it("defaults to global prisma client when no client is passed", async () => {
      const mockState = makeReadState();
      vi.mocked(prisma.workspaceChatReadState.findUnique).mockResolvedValueOnce(mockState as any);

      const result = await repository.findReadState(CHAT_ID, USER_ID_1);

      expect(result).toEqual(mockState);
      expect(prisma.workspaceChatReadState.findUnique).toHaveBeenCalledWith({
        where: {
          chatId_userId: {
            chatId: CHAT_ID,
            userId: USER_ID_1,
          },
        },
      });
    });
  });

  // ===========================================================================
  // H. advanceReadCursor()
  // ===========================================================================

  describe("advanceReadCursor()", () => {
    const advanceData: AdvanceReadCursorData = {
      chatId: CHAT_ID,
      userId: USER_ID_1,
      messageId: MSG_ID_2,
      messageCreatedAt: DATE_T2,
    };

    it("creates initial read state when no row exists for user", async () => {
      // 1. findUnique: no existing row
      mockClient.workspaceChatReadState.findUnique
        .mockResolvedValueOnce(null) // step 1 check
        .mockResolvedValueOnce(
          makeReadState({
            lastReadMessageId: MSG_ID_2,
            lastReadAt: DATE_T2,
          }),
        ); // step 4 final read

      mockClient.workspaceChatReadState.upsert.mockResolvedValueOnce({});
      mockClient.workspaceChatReadState.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await repository.advanceReadCursor(advanceData, mockClient as any);

      expect(mockClient.workspaceChatReadState.findUnique).toHaveBeenNthCalledWith(1, {
        where: { chatId_userId: { chatId: CHAT_ID, userId: USER_ID_1 } },
      });

      expect(mockClient.workspaceChatReadState.upsert).toHaveBeenCalledWith({
        where: { chatId_userId: { chatId: CHAT_ID, userId: USER_ID_1 } },
        create: {
          chatId: CHAT_ID,
          userId: USER_ID_1,
          lastReadMessageId: MSG_ID_2,
          lastReadAt: DATE_T2,
        },
        update: {},
      });

      expect(mockClient.workspaceChatReadState.updateMany).toHaveBeenCalledWith({
        where: {
          chatId: CHAT_ID,
          userId: USER_ID_1,
          OR: [
            { lastReadAt: null },
            { lastReadAt: { lt: DATE_T2 } },
            {
              lastReadAt: DATE_T2,
              lastReadMessageId: { lt: MSG_ID_2 },
            },
          ],
        },
        data: {
          lastReadMessageId: MSG_ID_2,
          lastReadAt: DATE_T2,
        },
      });

      expect(result.lastReadMessageId).toBe(MSG_ID_2);
      expect(result.lastReadAt).toEqual(DATE_T2);
    });

    it("updates read state when incoming message timestamp is strictly newer (T2 > T1)", async () => {
      const existingState = makeReadState({
        lastReadMessageId: MSG_ID_1,
        lastReadAt: DATE_T1,
      });

      mockClient.workspaceChatReadState.findUnique
        .mockResolvedValueOnce(existingState)
        .mockResolvedValueOnce(
          makeReadState({
            lastReadMessageId: MSG_ID_2,
            lastReadAt: DATE_T2,
          }),
        );
      mockClient.workspaceChatReadState.upsert.mockResolvedValueOnce({});
      mockClient.workspaceChatReadState.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await repository.advanceReadCursor(advanceData, mockClient as any);

      expect(result.lastReadMessageId).toBe(MSG_ID_2);
      expect(result.lastReadAt).toEqual(DATE_T2);
      expect(mockClient.workspaceChatReadState.updateMany).toHaveBeenCalledTimes(1);
    });

    it("monotonicity: does not advance cursor when incoming message is older (T1 < T2)", async () => {
      // Existing cursor is at T3
      const existingState = makeReadState({
        lastReadMessageId: MSG_ID_3,
        lastReadAt: DATE_T3,
      });

      // Attempting to advance to T1
      const olderData: AdvanceReadCursorData = {
        chatId: CHAT_ID,
        userId: USER_ID_1,
        messageId: MSG_ID_1,
        messageCreatedAt: DATE_T1,
      };

      mockClient.workspaceChatReadState.findUnique
        .mockResolvedValueOnce(existingState)
        .mockResolvedValueOnce(existingState); // Authoritative row remains at T3
      mockClient.workspaceChatReadState.upsert.mockResolvedValueOnce({});
      mockClient.workspaceChatReadState.updateMany.mockResolvedValueOnce({ count: 0 }); // updateMany matched 0 rows

      const result = await repository.advanceReadCursor(olderData, mockClient as any);

      // The authoritative row remains at MSG_ID_3 / DATE_T3
      expect(result.lastReadMessageId).toBe(MSG_ID_3);
      expect(result.lastReadAt).toEqual(DATE_T3);
    });

    it("tie-breaker: advances cursor when timestamps are equal and incoming messageId > existing", async () => {
      // Same timestamp DATE_T2, but MSG_ID_2 is lexicographically greater than MSG_ID_1
      const existingState = makeReadState({
        lastReadMessageId: MSG_ID_1,
        lastReadAt: DATE_T2,
      });

      mockClient.workspaceChatReadState.findUnique
        .mockResolvedValueOnce(existingState)
        .mockResolvedValueOnce(
          makeReadState({
            lastReadMessageId: MSG_ID_2,
            lastReadAt: DATE_T2,
          }),
        );
      mockClient.workspaceChatReadState.upsert.mockResolvedValueOnce({});
      mockClient.workspaceChatReadState.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await repository.advanceReadCursor(advanceData, mockClient as any);

      expect(result.lastReadMessageId).toBe(MSG_ID_2);
      expect(result.lastReadAt).toEqual(DATE_T2);
    });

    it("tie-breaker: does not advance cursor when timestamps are equal and incoming messageId <= existing", async () => {
      // Existing cursor has MSG_ID_2 at DATE_T2
      const existingState = makeReadState({
        lastReadMessageId: MSG_ID_2,
        lastReadAt: DATE_T2,
      });

      // Incoming cursor has MSG_ID_1 (smaller ID) at same DATE_T2
      const tieData: AdvanceReadCursorData = {
        chatId: CHAT_ID,
        userId: USER_ID_1,
        messageId: MSG_ID_1,
        messageCreatedAt: DATE_T2,
      };

      mockClient.workspaceChatReadState.findUnique
        .mockResolvedValueOnce(existingState)
        .mockResolvedValueOnce(existingState);
      mockClient.workspaceChatReadState.upsert.mockResolvedValueOnce({});
      mockClient.workspaceChatReadState.updateMany.mockResolvedValueOnce({ count: 0 });

      const result = await repository.advanceReadCursor(tieData, mockClient as any);

      expect(result.lastReadMessageId).toBe(MSG_ID_2);
      expect(result.lastReadAt).toEqual(DATE_T2);
    });

    it("state invariant: throws error when existing read state is partially populated (lastReadAt null but messageId set)", async () => {
      const inconsistentState = makeReadState({
        lastReadAt: null,
        lastReadMessageId: MSG_ID_1,
      });
      mockClient.workspaceChatReadState.findUnique.mockResolvedValueOnce(inconsistentState);

      await expect(
        repository.advanceReadCursor(advanceData, mockClient as any),
      ).rejects.toThrow(
        "Inconsistent read state detected: lastReadAt and lastReadMessageId must both be null or both populated",
      );

      expect(mockClient.workspaceChatReadState.upsert).not.toHaveBeenCalled();
    });

    it("state invariant: throws error when existing read state is partially populated (lastReadAt set but messageId null)", async () => {
      const inconsistentState = makeReadState({
        lastReadAt: DATE_T1,
        lastReadMessageId: null,
      });
      mockClient.workspaceChatReadState.findUnique.mockResolvedValueOnce(inconsistentState);

      await expect(
        repository.advanceReadCursor(advanceData, mockClient as any),
      ).rejects.toThrow(
        "Inconsistent read state detected: lastReadAt and lastReadMessageId must both be null or both populated",
      );

      expect(mockClient.workspaceChatReadState.upsert).not.toHaveBeenCalled();
    });

    it("propagates errors if upsert fails within the transaction", async () => {
      mockClient.workspaceChatReadState.findUnique.mockResolvedValueOnce(null);
      mockClient.workspaceChatReadState.upsert.mockRejectedValueOnce(
        new Error("Database connection dropped during upsert"),
      );

      await expect(
        repository.advanceReadCursor(advanceData, mockClient as any),
      ).rejects.toThrow("Database connection dropped during upsert");
    });

    it("propagates error and aborts sequence when updateMany fails, preventing final findUnique lookup", async () => {
      const existingState = makeReadState({
        lastReadMessageId: MSG_ID_1,
        lastReadAt: DATE_T1,
      });

      // 1. Initial read state is fetched successfully
      mockClient.workspaceChatReadState.findUnique.mockResolvedValueOnce(existingState);
      // 2. Upsert succeeds
      mockClient.workspaceChatReadState.upsert.mockResolvedValueOnce({});
      // 3. updateMany rejects with simulated database error
      mockClient.workspaceChatReadState.updateMany.mockRejectedValueOnce(
        new Error("Deadlock detected during updateMany"),
      );

      // 4. Error propagates to the caller
      await expect(
        repository.advanceReadCursor(advanceData, mockClient as any),
      ).rejects.toThrow("Deadlock detected during updateMany");

      // Verify initial read state lookup and upsert executed
      expect(mockClient.workspaceChatReadState.findUnique).toHaveBeenCalledTimes(1);
      expect(mockClient.workspaceChatReadState.upsert).toHaveBeenCalledTimes(1);
      expect(mockClient.workspaceChatReadState.updateMany).toHaveBeenCalledTimes(1);

      // 5. The final findUnique lookup does not execute
      expect(mockClient.workspaceChatReadState.findUnique).not.toHaveBeenCalledTimes(2);
    });

    it("reuses a supplied transaction client without opening another transaction via prisma.$transaction", async () => {
      const txMock = {
        workspaceChatReadState: {
          findUnique: vi.fn(),
          upsert: vi.fn(),
          updateMany: vi.fn(),
        },
      };

      const authoritativeState = makeReadState({
        lastReadMessageId: MSG_ID_2,
        lastReadAt: DATE_T2,
      });

      txMock.workspaceChatReadState.findUnique
        .mockResolvedValueOnce(null) // Step 1: consistency check
        .mockResolvedValueOnce(authoritativeState); // Step 4: final lookup
      txMock.workspaceChatReadState.upsert.mockResolvedValueOnce({});
      txMock.workspaceChatReadState.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await repository.advanceReadCursor(advanceData, txMock as any);

      // Verify operations used the supplied transaction client
      expect(txMock.workspaceChatReadState.findUnique).toHaveBeenCalledTimes(2);
      expect(txMock.workspaceChatReadState.upsert).toHaveBeenCalledTimes(1);
      expect(txMock.workspaceChatReadState.updateMany).toHaveBeenCalledTimes(1);

      // Verify global prisma.$transaction was NOT called
      expect(prisma.$transaction).not.toHaveBeenCalled();

      // Verify the final authoritative read state is returned correctly
      expect(result).toEqual(authoritativeState);
    });

    it("opens an interactive transaction when default prisma client is used", async () => {
      const updatedState = makeReadState({ lastReadMessageId: MSG_ID_2, lastReadAt: DATE_T2 });
      fakeTxClient.workspaceChatReadState.findUnique
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(updatedState);
      fakeTxClient.workspaceChatReadState.upsert.mockResolvedValueOnce({});
      fakeTxClient.workspaceChatReadState.updateMany.mockResolvedValueOnce({ count: 1 });

      const result = await repository.advanceReadCursor(advanceData);

      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(result).toEqual(updatedState);
      expect(fakeTxClient.workspaceChatReadState.upsert).toHaveBeenCalledTimes(1);
    });
  });

  // ===========================================================================
  // I. countUnreadMessages()
  // ===========================================================================

  describe("countUnreadMessages()", () => {
    const JOINED_AT = new Date("2026-10-31T17:00:00.000Z");

    it("counts all non-deleted messages from other users when user has no read state (null cursor)", async () => {
      mockClient.workspaceChatMessage.count.mockResolvedValueOnce(5);

      const count = await repository.countUnreadMessages(
        CHAT_ID,
        USER_ID_1,
        null,
        null,
        JOINED_AT,
        mockClient as any,
      );

      expect(count).toBe(5);
      expect(mockClient.workspaceChatMessage.count).toHaveBeenCalledWith({
        where: {
          chatId: CHAT_ID,
          deletedAt: null, // Excludes soft-deleted
          createdAt: { gte: JOINED_AT }, // Excludes messages from before the user joined
          OR: [
            { senderId: null }, // Includes deleted accounts
            { senderId: { not: USER_ID_1 } }, // Excludes actor's messages
          ],
        },
      });
    });

    it("counts messages newer than (lastReadAt, lastReadMessageId) with composite cursor condition", async () => {
      mockClient.workspaceChatMessage.count.mockResolvedValueOnce(3);

      const count = await repository.countUnreadMessages(
        CHAT_ID,
        USER_ID_1,
        DATE_T1,
        MSG_ID_1,
        JOINED_AT,
        mockClient as any,
      );

      expect(count).toBe(3);
      expect(mockClient.workspaceChatMessage.count).toHaveBeenCalledWith({
        where: {
          chatId: CHAT_ID,
          deletedAt: null,
          createdAt: { gte: JOINED_AT },
          OR: [
            { senderId: null },
            { senderId: { not: USER_ID_1 } },
          ],
          AND: [
            {
              OR: [
                { createdAt: { gt: DATE_T1 } },
                {
                  createdAt: DATE_T1,
                  id: { gt: MSG_ID_1 },
                },
              ],
            },
          ],
        },
      });
    });

    it("excludes messages sent by the actor and soft-deleted messages", async () => {
      mockClient.workspaceChatMessage.count.mockResolvedValueOnce(0);

      await repository.countUnreadMessages(
        CHAT_ID,
        USER_ID_1,
        DATE_T1,
        MSG_ID_1,
        JOINED_AT,
        mockClient as any,
      );

      const queryWhere = mockClient.workspaceChatMessage.count.mock.calls[0][0].where;
      expect(queryWhere.deletedAt).toBeNull();
      expect(queryWhere.OR).toContainEqual({ senderId: { not: USER_ID_1 } });
    });

    it("includes messages where senderId is null (account deleted)", async () => {
      mockClient.workspaceChatMessage.count.mockResolvedValueOnce(2);

      await repository.countUnreadMessages(
        CHAT_ID,
        USER_ID_1,
        DATE_T1,
        MSG_ID_1,
        JOINED_AT,
        mockClient as any,
      );

      const queryWhere = mockClient.workspaceChatMessage.count.mock.calls[0][0].where;
      expect(queryWhere.OR).toContainEqual({ senderId: null });
    });

    it("throws an error when read state is partially populated (lastReadAt set, lastReadMessageId null)", async () => {
      await expect(
        repository.countUnreadMessages(
          CHAT_ID,
          USER_ID_1,
          DATE_T1,
          null,
          JOINED_AT,
          mockClient as any,
        ),
      ).rejects.toThrow(
        "Inconsistent read state detected: lastReadAt and lastReadMessageId must both be null or both populated",
      );

      expect(mockClient.workspaceChatMessage.count).not.toHaveBeenCalled();
    });

    it("throws an error when read state is partially populated (lastReadAt null, lastReadMessageId set)", async () => {
      await expect(
        repository.countUnreadMessages(
          CHAT_ID,
          USER_ID_1,
          null,
          MSG_ID_1,
          JOINED_AT,
          mockClient as any,
        ),
      ).rejects.toThrow(
        "Inconsistent read state detected: lastReadAt and lastReadMessageId must both be null or both populated",
      );

      expect(mockClient.workspaceChatMessage.count).not.toHaveBeenCalled();
    });

    it("defaults to global prisma client when no client is passed", async () => {
      vi.mocked(prisma.workspaceChatMessage.count).mockResolvedValueOnce(7 as any);

      const count = await repository.countUnreadMessages(CHAT_ID, USER_ID_1, null, null, JOINED_AT);

      expect(count).toBe(7);
      expect(prisma.workspaceChatMessage.count).toHaveBeenCalledWith({
        where: {
          chatId: CHAT_ID,
          deletedAt: null,
          createdAt: { gte: JOINED_AT },
          OR: [
            { senderId: null },
            { senderId: { not: USER_ID_1 } },
          ],
        },
      });
    });
  });
});

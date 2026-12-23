import { describe, it, expect, vi, beforeEach } from "vitest";
import { WorkspaceChatService } from "./workspace-chat.service.js";
import type {
  SendMessageInput,
  GetMessagesQueryInput,
} from "./workspace-chat.validator.js";
import type { WorkspaceChatEmitterInterface } from "./workspace-chat.emitter.js";
import { WorkspaceChatRepository } from "./workspace-chat.repository.js";
import { MembershipRepository } from "../memberships/membership.repository.js";
import {
  DocumentAccessService,
  type ResolvedDocumentAccess,
} from "../document-access/document-access.service.js";
import {
  toWorkspaceChatDTO,
  toChatMessageDTO,
  type RawChatMessageWithRelations,
} from "./workspace-chat.dto.js";
import {
  encodeChatCursor,
  type ValidatedChatCursor,
} from "./workspace-chat.pagination.js";
import type {
  WorkspaceChat,
  WorkspaceChatReadState,
  WorkspaceRole,
  Prisma,
} from "../../generated/prisma/client.js";
import {
  BadRequestError,
  ForbiddenError,
  NotFoundError,
} from "../../errors/app.error.js";
import { prisma } from "../../lib/prisma.js";

// ─── Test Fixtures & Constants ───────────────────────────────────────────────

const WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const CHAT_ID = "00000000-0000-4000-8000-000000000002";
const ACTOR_USER_ID = "00000000-0000-4000-8000-000000000003";
const OTHER_USER_ID = "00000000-0000-4000-8000-000000000004";
const DOCUMENT_ID = "00000000-0000-4000-8000-000000000005";
const MESSAGE_ID_1 = "00000000-0000-4000-8000-000000000010";
const MESSAGE_ID_2 = "00000000-0000-4000-8000-000000000020";

const DATE_T1 = new Date("2026-10-31T18:00:00.000Z");
const DATE_T2 = new Date("2026-10-31T18:05:00.000Z");
const DATE_T3 = new Date("2026-10-31T18:10:00.000Z");

const fakeTx = { _isFakeTx: true } as unknown as Prisma.TransactionClient;

function makeMembershipRecord(
  role: WorkspaceRole = "EDITOR",
  userId: string = ACTOR_USER_ID,
) {
  return {
    id: `mem-${userId}`,
    workspaceId: WORKSPACE_ID,
    userId,
    role,
    createdAt: DATE_T1,
    updatedAt: DATE_T1,
    user: {
      id: userId,
      email: `${userId}@example.com`,
      name: "Test User",
    },
  };
}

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
    id: MESSAGE_ID_1,
    chatId: CHAT_ID,
    senderId: ACTOR_USER_ID,
    content: "Valid chat message content",
    documentId: null,
    replyToMessageId: null,
    deletedAt: null,
    createdAt: DATE_T1,
    updatedAt: DATE_T1,
    sender: {
      id: ACTOR_USER_ID,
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
    userId: ACTOR_USER_ID,
    lastReadMessageId: MESSAGE_ID_1,
    lastReadAt: DATE_T1,
    createdAt: DATE_T1,
    updatedAt: DATE_T1,
    ...overrides,
  };
}

function makeResolvedDocumentAccess(
  canRead = true,
  overrides: Partial<ResolvedDocumentAccess> = {},
): ResolvedDocumentAccess {
  return {
    userId: ACTOR_USER_ID,
    workspaceRole: "EDITOR",
    documentRole: null,
    effectiveAccess: "EDITOR",
    accessSource: "WORKSPACE",
    canRead,
    canComment: true,
    canEdit: true,
    canManageAccess: false,
    canShare: true,
    canRename: true,
    canMove: true,
    canDelete: true,
    isOverridden: false,
    ...overrides,
  };
}

// ─── Test Suite ──────────────────────────────────────────────────────────────

describe("WorkspaceChatService", () => {
  let mockChatRepo: {
    findChatByWorkspaceId: ReturnType<typeof vi.fn>;
    getOrCreateChat: ReturnType<typeof vi.fn>;
    createMessage: ReturnType<typeof vi.fn>;
    findMessageById: ReturnType<typeof vi.fn>;
    findMessages: ReturnType<typeof vi.fn>;
    softDeleteMessage: ReturnType<typeof vi.fn>;
    findReadState: ReturnType<typeof vi.fn>;
    advanceReadCursor: ReturnType<typeof vi.fn>;
    countUnreadMessages: ReturnType<typeof vi.fn>;
  };

  let mockMembershipRepo: {
    findMembership: ReturnType<typeof vi.fn>;
  };

  let mockDocAccessService: {
    resolveDocumentAccess: ReturnType<typeof vi.fn>;
  };

  let mockDb: {
    $transaction: ReturnType<typeof vi.fn>;
  };

  let mockEmitter: {
    emitMessageCreated: ReturnType<typeof vi.fn>;
    emitMessageDeleted: ReturnType<typeof vi.fn>;
  };

  let service: WorkspaceChatService;

  beforeEach(() => {
    vi.clearAllMocks();

    mockChatRepo = {
      findChatByWorkspaceId: vi.fn(),
      getOrCreateChat: vi.fn(),
      createMessage: vi.fn(),
      findMessageById: vi.fn(),
      findMessages: vi.fn(),
      softDeleteMessage: vi.fn(),
      findReadState: vi.fn(),
      advanceReadCursor: vi.fn(),
      countUnreadMessages: vi.fn(),
    };

    mockMembershipRepo = {
      findMembership: vi.fn(),
    };

    mockDocAccessService = {
      resolveDocumentAccess: vi.fn(),
    };

    mockDb = {
      $transaction: vi.fn(async (cb: (tx: any) => Promise<any>) => cb(fakeTx)),
    };

    mockEmitter = {
      emitMessageCreated: vi.fn(),
      emitMessageDeleted: vi.fn(),
    };

    service = new WorkspaceChatService(
      mockChatRepo as unknown as WorkspaceChatRepository,
      mockMembershipRepo as unknown as MembershipRepository,
      mockDocAccessService as unknown as DocumentAccessService,
      mockDb as unknown as typeof prisma,
      mockEmitter as unknown as WorkspaceChatEmitterInterface,
    );
  });

  // ===========================================================================
  // A. getChat()
  // ===========================================================================

  describe("getChat()", () => {
    it("allows active workspace member to retrieve chat room", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("EDITOR"));
      const chat = makeWorkspaceChat();
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(chat);

      const result = await service.getChat(WORKSPACE_ID, ACTOR_USER_ID);

      expect(result).toEqual(toWorkspaceChatDTO(chat));
      expect(mockMembershipRepo.findMembership).toHaveBeenCalledWith(
        WORKSPACE_ID,
        ACTOR_USER_ID,
        mockDb,
      );
      expect(mockChatRepo.getOrCreateChat).toHaveBeenCalledWith(WORKSPACE_ID);
    });

    it("lazily creates chat room when it does not yet exist", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("OWNER"));
      const newChat = makeWorkspaceChat({ id: "lazily-created-chat-id" });
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(newChat);

      const result = await service.getChat(WORKSPACE_ID, ACTOR_USER_ID);

      expect(result.id).toBe("lazily-created-chat-id");
      expect(mockChatRepo.getOrCreateChat).toHaveBeenCalledWith(WORKSPACE_ID);
    });

    it("throws NotFoundError when actor is not an active workspace member (anti-enumeration)", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.getChat(WORKSPACE_ID, "non-member-user-id"),
      ).rejects.toThrow(NotFoundError);

      expect(mockMembershipRepo.findMembership).toHaveBeenCalledWith(
        WORKSPACE_ID,
        "non-member-user-id",
        mockDb,
      );
      expect(mockChatRepo.getOrCreateChat).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // B. getMessages()
  // ===========================================================================

  describe("getMessages()", () => {
    it("allows active member to retrieve message history with default pagination", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const rawMsg1 = makeRawChatMessage({ id: MESSAGE_ID_1, createdAt: DATE_T1 });
      const rawMsg2 = makeRawChatMessage({ id: MESSAGE_ID_2, createdAt: DATE_T2 });

      mockChatRepo.findMessages.mockResolvedValueOnce({
        items: [rawMsg1, rawMsg2],
        hasMore: false,
        nextCursor: null,
      });

      // MAINT-03: the route schema applies the default limit (30) before the service runs
      const result = await service.getMessages(WORKSPACE_ID, ACTOR_USER_ID, { limit: 30 });

      expect(result.messages).toHaveLength(2);
      expect(result.hasMore).toBe(false);
      expect(result.nextCursor).toBeNull();
      expect(mockChatRepo.findMessages).toHaveBeenCalledWith(CHAT_ID, {
        limit: 30,
        cursor: null,
      });
    });

    it("passes custom limit correctly to repository", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());
      mockChatRepo.findMessages.mockResolvedValueOnce({
        items: [],
        hasMore: false,
        nextCursor: null,
      });

      const query: GetMessagesQueryInput = { limit: 15 };
      await service.getMessages(WORKSPACE_ID, ACTOR_USER_ID, query);

      expect(mockChatRepo.findMessages).toHaveBeenCalledWith(CHAT_ID, {
        limit: 15,
        cursor: null,
      });
    });

    it("decodes valid pagination cursor and passes ValidatedChatCursor to repository", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const validCursor: ValidatedChatCursor = {
        createdAt: DATE_T2,
        id: MESSAGE_ID_2,
      };
      const encodedCursor = encodeChatCursor(validCursor);

      const nextCursorData: ValidatedChatCursor = {
        createdAt: DATE_T1,
        id: MESSAGE_ID_1,
      };

      mockChatRepo.findMessages.mockResolvedValueOnce({
        items: [makeRawChatMessage()],
        hasMore: true,
        nextCursor: nextCursorData,
      });

      const result = await service.getMessages(WORKSPACE_ID, ACTOR_USER_ID, {
        limit: 30,
        cursor: encodedCursor,
      });

      expect(mockChatRepo.findMessages).toHaveBeenCalledWith(CHAT_ID, {
        limit: 30,
        cursor: validCursor,
      });
      expect(result.hasMore).toBe(true);
      expect(result.nextCursor).toBe(encodeChatCursor(nextCursorData));
    });

    it("throws BadRequestError when cursor is malformed or invalid", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      await expect(
        service.getMessages(WORKSPACE_ID, ACTOR_USER_ID, {
          limit: 30,
          cursor: "invalid-base64url-cursor",
        }),
      ).rejects.toThrow(BadRequestError);

      expect(mockChatRepo.findMessages).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when caller is not a member and does not call repository (anti-enumeration)", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.getMessages(WORKSPACE_ID, ACTOR_USER_ID, { limit: 30 }),
      ).rejects.toThrow(NotFoundError);

      expect(mockChatRepo.getOrCreateChat).not.toHaveBeenCalled();
      expect(mockChatRepo.findMessages).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // C. sendMessage()
  // ===========================================================================

  describe("sendMessage()", () => {
    it("successfully sends and persists a valid chat message", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const input: SendMessageInput = {
        content: "Hello team, let's review the document.",
      };

      const createdRecord = makeRawChatMessage({
        content: input.content,
      });
      mockChatRepo.createMessage.mockResolvedValueOnce(createdRecord);

      const result = await service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, input);

      expect(result).toEqual(toChatMessageDTO(createdRecord));
      expect(mockChatRepo.createMessage).toHaveBeenCalledWith({
        chatId: CHAT_ID,
        senderId: ACTOR_USER_ID,
        content: "Hello team, let's review the document.",
        documentId: null,
        replyToMessageId: null,
      });
    });

    // MAINT-03: trimming and the empty / 5000-character content rules are enforced by the
    // route schema (workspace-chat.validator.test.ts, workspace-chat.routes.test.ts), not here.

    it("derives senderId strictly from the authenticated actor", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const createdRecord = makeRawChatMessage();
      mockChatRepo.createMessage.mockResolvedValueOnce(createdRecord);

      await service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
        content: "Valid content",
      });

      expect(mockChatRepo.createMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          senderId: ACTOR_USER_ID,
        }),
      );
    });

    it("validates document reference via DocumentAccessService and allows when actor has read access", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedDocumentAccess(true),
      );

      const createdRecord = makeRawChatMessage({
        documentId: DOCUMENT_ID,
        document: { id: DOCUMENT_ID, name: "Project Specs" },
      });
      mockChatRepo.createMessage.mockResolvedValueOnce(createdRecord);

      const result = await service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
        content: "Check this document",
        documentId: DOCUMENT_ID,
      });

      expect(result.document?.id).toBe(DOCUMENT_ID);
      expect(result.document?.name).toBe("Project Specs");
      expect(mockDocAccessService.resolveDocumentAccess).toHaveBeenCalledWith(
        WORKSPACE_ID,
        DOCUMENT_ID,
        ACTOR_USER_ID,
      );
      expect(mockChatRepo.createMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          documentId: DOCUMENT_ID,
        }),
      );
    });

    it("rejects document reference with ForbiddenError when actor cannot read document", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedDocumentAccess(false), // canRead: false
      );

      await expect(
        service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
          content: "Restricted document",
          documentId: DOCUMENT_ID,
        }),
      ).rejects.toThrow(ForbiddenError);

      expect(mockChatRepo.createMessage).not.toHaveBeenCalled();
    });

    it("rejects document from another workspace through DocumentAccessService NotFoundError propagation", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      mockDocAccessService.resolveDocumentAccess.mockRejectedValueOnce(
        new NotFoundError("Document not found"),
      );

      await expect(
        service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
          content: "Foreign document",
          documentId: "foreign-doc-id",
        }),
      ).rejects.toThrow("Document not found");

      expect(mockChatRepo.createMessage).not.toHaveBeenCalled();
    });

    it("accepts a valid reply target from the same chat room", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const parentMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID, // sent by someone else
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(parentMessage);

      const createdRecord = makeRawChatMessage({
        id: MESSAGE_ID_2,
        replyToMessageId: MESSAGE_ID_1,
        replyToMessage: {
          id: MESSAGE_ID_1,
          content: "Original message",
          deletedAt: null,
          sender: {
            id: OTHER_USER_ID,
            name: "Bob Other",
          },
        },
      });
      mockChatRepo.createMessage.mockResolvedValueOnce(createdRecord);

      const result = await service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
        content: "Replying to your message",
        replyToMessageId: MESSAGE_ID_1,
      });

      expect(result.replyTo?.id).toBe(MESSAGE_ID_1);
      expect(result.replyTo?.content).toBe("Original message");
      expect(result.replyTo?.isDeleted).toBe(false);
      expect(mockChatRepo.findMessageById).toHaveBeenCalledWith(CHAT_ID, MESSAGE_ID_1);
      expect(mockChatRepo.createMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          replyToMessageId: MESSAGE_ID_1,
        }),
      );
    });

    it("rejects reply target that does not exist in the chat room with NotFoundError", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      mockChatRepo.findMessageById.mockResolvedValueOnce(null);

      await expect(
        service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
          content: "Reply to missing message",
          replyToMessageId: "missing-msg-id",
        }),
      ).rejects.toThrow(NotFoundError);

      expect(mockChatRepo.createMessage).not.toHaveBeenCalled();
    });

    it("rejects self-reply with BadRequestError", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const myOwnMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: ACTOR_USER_ID, // sent by the actor
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(myOwnMessage);

      await expect(
        service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
          content: "Replying to myself",
          replyToMessageId: MESSAGE_ID_1,
        }),
      ).rejects.toThrow("You cannot reply to your own message");

      expect(mockChatRepo.createMessage).not.toHaveBeenCalled();
    });

    it("allows replying to an already soft-deleted message in the same chat room", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const deletedParentMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
        deletedAt: DATE_T1, // message was soft-deleted
        content: "",
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(deletedParentMessage);

      const createdRecord = makeRawChatMessage({
        id: MESSAGE_ID_2,
        replyToMessageId: MESSAGE_ID_1,
        replyToMessage: {
          id: MESSAGE_ID_1,
          content: "",
          deletedAt: DATE_T1,
          sender: {
            id: OTHER_USER_ID,
            name: "Bob Other",
          },
        },
      });
      mockChatRepo.createMessage.mockResolvedValueOnce(createdRecord);

      const result = await service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
        content: "Replying to deleted message",
        replyToMessageId: MESSAGE_ID_1,
      });

      expect(result.replyTo?.id).toBe(MESSAGE_ID_1);
      expect(result.replyTo?.isDeleted).toBe(true);
      expect(result.replyTo?.content).toBe("[This message was deleted]");
      expect(mockChatRepo.createMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          replyToMessageId: MESSAGE_ID_1,
        }),
      );
    });

    // ─── Step 4.5: Real-Time Emitter Integration (sendMessage) ───────────
    it("invokes emitter.emitMessageCreated exactly once with correct workspaceId and DTO upon successful message creation", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const createdRecord = makeRawChatMessage({ content: "Hello broadcast" });
      mockChatRepo.createMessage.mockResolvedValueOnce(createdRecord);

      const result = await service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
        content: "Hello broadcast",
      });

      expect(mockEmitter.emitMessageCreated).toHaveBeenCalledTimes(1);
      expect(mockEmitter.emitMessageCreated).toHaveBeenCalledWith(
        WORKSPACE_ID,
        result,
      );
    });

    it("does not invoke emitter.emitMessageCreated on validation failure", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());
      // A business-rule rejection (self-reply); input-shape rules are the route schema's job
      mockChatRepo.findMessageById.mockResolvedValueOnce(
        makeRawChatMessage({ id: MESSAGE_ID_1, senderId: ACTOR_USER_ID }),
      );

      await expect(
        service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
          content: "Replying to myself",
          replyToMessageId: MESSAGE_ID_1,
        }),
      ).rejects.toThrow(BadRequestError);

      expect(mockEmitter.emitMessageCreated).not.toHaveBeenCalled();
    });

    it("does not invoke emitter.emitMessageCreated on authorization failure", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedDocumentAccess(false),
      );

      await expect(
        service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
          content: "Valid content",
          documentId: DOCUMENT_ID,
        }),
      ).rejects.toThrow(ForbiddenError);

      expect(mockEmitter.emitMessageCreated).not.toHaveBeenCalled();
    });

    it("does not invoke emitter.emitMessageCreated on repository persistence failure", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());
      mockChatRepo.createMessage.mockRejectedValueOnce(
        new Error("Database connection dropped"),
      );

      await expect(
        service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
          content: "Valid content",
        }),
      ).rejects.toThrow("Database connection dropped");

      expect(mockEmitter.emitMessageCreated).not.toHaveBeenCalled();
    });

    // ─── RT-03: REST response and broadcast carry the same message ───────
    it("RT-03: emits exactly once with the same DTO object it returns (same message.id)", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());
      mockChatRepo.createMessage.mockResolvedValueOnce(
        makeRawChatMessage({ id: MESSAGE_ID_2, content: "Same message both paths" }),
      );

      const result = await service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
        content: "Same message both paths",
      });

      expect(mockEmitter.emitMessageCreated).toHaveBeenCalledTimes(1);
      const [emittedWorkspaceId, emittedMessage] = mockEmitter.emitMessageCreated.mock.calls[0]!;
      expect(emittedWorkspaceId).toBe(WORKSPACE_ID);
      expect(emittedMessage).toBe(result);
      expect(emittedMessage.id).toBe(MESSAGE_ID_2);
      expect(result.id).toBe(MESSAGE_ID_2);
    });

    it("RT-03: emits only after the message has been persisted", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());
      const steps: string[] = [];
      mockChatRepo.createMessage.mockImplementationOnce(async () => {
        steps.push("persist:start");
        await Promise.resolve();
        steps.push("persist:done");
        return makeRawChatMessage();
      });
      mockEmitter.emitMessageCreated.mockImplementationOnce(() => {
        steps.push("emit");
      });

      await service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, { content: "Ordered" });

      expect(steps).toEqual(["persist:start", "persist:done", "emit"]);
    });

    it("RT-03: does not emit when the actor is not a member", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, { content: "Hello" }),
      ).rejects.toThrow(NotFoundError);

      expect(mockChatRepo.createMessage).not.toHaveBeenCalled();
      expect(mockEmitter.emitMessageCreated).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when actor is not an active workspace member (anti-enumeration)", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.sendMessage(WORKSPACE_ID, ACTOR_USER_ID, {
          content: "Hello",
        }),
      ).rejects.toThrow(NotFoundError);

      expect(mockChatRepo.getOrCreateChat).not.toHaveBeenCalled();
      expect(mockChatRepo.createMessage).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // D. deleteMessage()
  // ===========================================================================

  describe("deleteMessage()", () => {
    it("allows message author to delete their own message (even with VIEWER role)", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("VIEWER"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const ownMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: ACTOR_USER_ID,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(ownMessage);

      const deletedRecord = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: ACTOR_USER_ID,
        deletedAt: DATE_T2,
        content: "",
      });
      mockChatRepo.softDeleteMessage.mockResolvedValueOnce({
        status: "NEWLY_DELETED",
        message: deletedRecord,
      });

      const result = await service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID);

      expect(result).toEqual(toChatMessageDTO(deletedRecord));
      expect(mockChatRepo.softDeleteMessage).toHaveBeenCalledWith(CHAT_ID, MESSAGE_ID_1);
    });

    it("allows workspace OWNER to delete another member's message", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("OWNER"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const otherMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(otherMessage);

      const deletedRecord = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
        deletedAt: DATE_T2,
        content: "",
      });
      mockChatRepo.softDeleteMessage.mockResolvedValueOnce({
        status: "NEWLY_DELETED",
        message: deletedRecord,
      });

      const result = await service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID);

      expect(result).toEqual(toChatMessageDTO(deletedRecord));
      expect(mockChatRepo.softDeleteMessage).toHaveBeenCalledWith(CHAT_ID, MESSAGE_ID_1);
    });

    it("allows workspace ADMIN to delete another member's message", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("ADMIN"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const otherMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(otherMessage);

      const deletedRecord = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
        deletedAt: DATE_T2,
        content: "",
      });
      mockChatRepo.softDeleteMessage.mockResolvedValueOnce({
        status: "NEWLY_DELETED",
        message: deletedRecord,
      });

      const result = await service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID);

      expect(result).toEqual(toChatMessageDTO(deletedRecord));
      expect(mockChatRepo.softDeleteMessage).toHaveBeenCalledWith(CHAT_ID, MESSAGE_ID_1);
    });

    it("rejects non-author EDITOR attempting to delete another member's message with ForbiddenError", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("EDITOR"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const otherMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(otherMessage);

      await expect(
        service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID),
      ).rejects.toThrow(ForbiddenError);

      expect(mockChatRepo.softDeleteMessage).not.toHaveBeenCalled();
    });

    it("rejects non-author VIEWER attempting to delete another member's message with ForbiddenError", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("VIEWER"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const otherMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(otherMessage);

      await expect(
        service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID),
      ).rejects.toThrow("You do not have permission to delete this message");

      expect(mockChatRepo.softDeleteMessage).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when message does not exist in the chat room", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("OWNER"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      mockChatRepo.findMessageById.mockResolvedValueOnce(null);

      await expect(
        service.deleteMessage(WORKSPACE_ID, "missing-msg-id", ACTOR_USER_ID),
      ).rejects.toThrow(NotFoundError);

      expect(mockChatRepo.softDeleteMessage).not.toHaveBeenCalled();
    });

    it("throws NotFoundError if repository softDeleteMessage returns status NOT_FOUND", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("OWNER"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const otherMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(otherMessage);

      mockChatRepo.softDeleteMessage.mockResolvedValueOnce({
        status: "NOT_FOUND",
      });

      await expect(
        service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID),
      ).rejects.toThrow(NotFoundError);

      expect(mockEmitter.emitMessageDeleted).not.toHaveBeenCalled();
    });

    it("handles already-deleted message idempotently (status: ALREADY_DELETED)", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("ADMIN"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const alreadyDeletedMsg = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
        deletedAt: DATE_T1,
        content: "",
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(alreadyDeletedMsg);

      mockChatRepo.softDeleteMessage.mockResolvedValueOnce({
        status: "ALREADY_DELETED",
        message: alreadyDeletedMsg,
      });

      const result = await service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID);

      expect(result).toEqual(toChatMessageDTO(alreadyDeletedMsg));
    });

    it("throws NotFoundError when actor is not a workspace member (anti-enumeration)", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID),
      ).rejects.toThrow(NotFoundError);

      expect(mockChatRepo.getOrCreateChat).not.toHaveBeenCalled();
      expect(mockChatRepo.findMessageById).not.toHaveBeenCalled();
      expect(mockChatRepo.softDeleteMessage).not.toHaveBeenCalled();
    });

    // ─── Step 4.5: Real-Time Emitter Integration (deleteMessage) ───────────
    it("invokes emitter.emitMessageDeleted exactly once with correct arguments for a newly deleted message", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("OWNER"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const messageRecord = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(messageRecord);

      const deletedRecord = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
        deletedAt: DATE_T2,
        content: "",
      });
      mockChatRepo.softDeleteMessage.mockResolvedValueOnce({
        status: "NEWLY_DELETED",
        message: deletedRecord,
      });

      const result = await service.deleteMessage(
        WORKSPACE_ID,
        MESSAGE_ID_1,
        ACTOR_USER_ID,
      );

      expect(result.content).toBe("[This message was deleted]");
      expect(result.isDeleted).toBe(true);

      expect(mockEmitter.emitMessageDeleted).toHaveBeenCalledTimes(1);
      expect(mockEmitter.emitMessageDeleted).toHaveBeenCalledWith(
        WORKSPACE_ID,
        CHAT_ID,
        MESSAGE_ID_1,
        result,
      );

      const fourthArg = mockEmitter.emitMessageDeleted.mock.calls[0][3];
      expect(fourthArg.content).toBe("[This message was deleted]");
      expect(fourthArg.isDeleted).toBe(true);
    });

    it("does not invoke emitter.emitMessageDeleted when message was already deleted (status: ALREADY_DELETED)", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("ADMIN"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const alreadyDeletedMsg = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
        deletedAt: DATE_T1,
        content: "",
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(alreadyDeletedMsg);

      mockChatRepo.softDeleteMessage.mockResolvedValueOnce({
        status: "ALREADY_DELETED",
        message: alreadyDeletedMsg,
      });

      await service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID);

      expect(mockEmitter.emitMessageDeleted).not.toHaveBeenCalled();
    });

    it("does not invoke emitter.emitMessageDeleted on unauthorized deletion attempt", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("VIEWER"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const otherMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        senderId: OTHER_USER_ID,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(otherMessage);

      await expect(
        service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID),
      ).rejects.toThrow(ForbiddenError);

      expect(mockEmitter.emitMessageDeleted).not.toHaveBeenCalled();
    });

    it("does not invoke emitter.emitMessageDeleted on missing message or repository failure", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("OWNER"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());
      mockChatRepo.findMessageById.mockResolvedValueOnce(null);

      await expect(
        service.deleteMessage(WORKSPACE_ID, "missing-id", ACTOR_USER_ID),
      ).rejects.toThrow(NotFoundError);

      expect(mockEmitter.emitMessageDeleted).not.toHaveBeenCalled();

      // Repository softDeleteMessage throwing error
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord("OWNER"));
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());
      mockChatRepo.findMessageById.mockResolvedValueOnce(
        makeRawChatMessage({ id: MESSAGE_ID_1, senderId: ACTOR_USER_ID }),
      );
      mockChatRepo.softDeleteMessage.mockRejectedValueOnce(
        new Error("Prisma failure"),
      );

      await expect(
        service.deleteMessage(WORKSPACE_ID, MESSAGE_ID_1, ACTOR_USER_ID),
      ).rejects.toThrow("Prisma failure");

      expect(mockEmitter.emitMessageDeleted).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // E. advanceReadCursor()
  // ===========================================================================

  describe("advanceReadCursor()", () => {
    it("atomically advances read cursor and returns updated read state DTO", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const message = makeRawChatMessage({
        id: MESSAGE_ID_2,
        createdAt: DATE_T2,
        deletedAt: null,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(message);

      const updatedReadState = makeReadState({
        lastReadMessageId: MESSAGE_ID_2,
        lastReadAt: DATE_T2,
      });
      mockChatRepo.advanceReadCursor.mockResolvedValueOnce(updatedReadState);

      const result = await service.advanceReadCursor(
        WORKSPACE_ID,
        ACTOR_USER_ID,
        MESSAGE_ID_2,
      );

      expect(result.lastReadMessageId).toBe(MESSAGE_ID_2);
      expect(result.lastReadAt).toEqual(DATE_T2);

      expect(mockDb.$transaction).toHaveBeenCalledTimes(1);
      expect(mockChatRepo.findMessageById).toHaveBeenCalledWith(CHAT_ID, MESSAGE_ID_2, fakeTx);
      expect(mockChatRepo.advanceReadCursor).toHaveBeenCalledWith(
        {
          chatId: CHAT_ID,
          userId: ACTOR_USER_ID,
          messageId: MESSAGE_ID_2,
          messageCreatedAt: DATE_T2, // verified database timestamp
        },
        fakeTx,
      );
    });

    it("throws NotFoundError when target message does not exist in the chat room", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      mockChatRepo.findMessageById.mockResolvedValueOnce(null);

      await expect(
        service.advanceReadCursor(WORKSPACE_ID, ACTOR_USER_ID, "missing-msg-id"),
      ).rejects.toThrow(NotFoundError);

      expect(mockChatRepo.advanceReadCursor).not.toHaveBeenCalled();
    });

    it("rejects advancing read cursor to a soft-deleted message with BadRequestError", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const deletedMessage = makeRawChatMessage({
        id: MESSAGE_ID_1,
        deletedAt: DATE_T1,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(deletedMessage);

      await expect(
        service.advanceReadCursor(WORKSPACE_ID, ACTOR_USER_ID, MESSAGE_ID_1),
      ).rejects.toThrow("Cannot advance read cursor to a deleted message");

      expect(mockChatRepo.advanceReadCursor).not.toHaveBeenCalled();
    });

    it("derives messageCreatedAt strictly from the database record, not from client input", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const messageWithDbDate = makeRawChatMessage({
        id: MESSAGE_ID_2,
        createdAt: DATE_T3,
        deletedAt: null,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(messageWithDbDate);

      const updatedReadState = makeReadState({
        lastReadMessageId: MESSAGE_ID_2,
        lastReadAt: DATE_T3,
      });
      mockChatRepo.advanceReadCursor.mockResolvedValueOnce(updatedReadState);

      await service.advanceReadCursor(WORKSPACE_ID, ACTOR_USER_ID, MESSAGE_ID_2);

      expect(mockChatRepo.advanceReadCursor).toHaveBeenCalledWith(
        expect.objectContaining({
          messageCreatedAt: DATE_T3,
        }),
        fakeTx,
      );
    });

    it("throws NotFoundError when actor is not an active workspace member (anti-enumeration)", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.advanceReadCursor(WORKSPACE_ID, ACTOR_USER_ID, MESSAGE_ID_1),
      ).rejects.toThrow(NotFoundError);

      expect(mockDb.$transaction).not.toHaveBeenCalled();
      expect(mockChatRepo.advanceReadCursor).not.toHaveBeenCalled();
    });

    it("propagates errors if repository advanceReadCursor rejects inside transaction", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const message = makeRawChatMessage({
        id: MESSAGE_ID_2,
        createdAt: DATE_T2,
        deletedAt: null,
      });
      mockChatRepo.findMessageById.mockResolvedValueOnce(message);
      mockChatRepo.advanceReadCursor.mockRejectedValueOnce(
        new Error("Deadlock in transaction"),
      );

      await expect(
        service.advanceReadCursor(WORKSPACE_ID, ACTOR_USER_ID, MESSAGE_ID_2),
      ).rejects.toThrow("Deadlock in transaction");
    });
  });

  // ===========================================================================
  // F. getUnreadCount()
  // ===========================================================================

  describe("getUnreadCount()", () => {
    it("returns unread count and hasUnread: true when count > 0", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const readState = makeReadState({
        lastReadMessageId: MESSAGE_ID_1,
        lastReadAt: DATE_T1,
      });
      mockChatRepo.findReadState.mockResolvedValueOnce(readState);
      mockChatRepo.countUnreadMessages.mockResolvedValueOnce(4);

      const result = await service.getUnreadCount(WORKSPACE_ID, ACTOR_USER_ID);

      expect(result).toEqual({
        chatId: CHAT_ID,
        unreadCount: 4,
        hasUnread: true,
      });

      expect(mockChatRepo.findReadState).toHaveBeenCalledWith(CHAT_ID, ACTOR_USER_ID);
      expect(mockChatRepo.countUnreadMessages).toHaveBeenCalledWith(
        CHAT_ID,
        ACTOR_USER_ID,
        DATE_T1,
        MESSAGE_ID_1,
        DATE_T1,
      );
    });

    it("returns unread count: 0 and hasUnread: false when count is 0", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(makeMembershipRecord());
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      const readState = makeReadState({
        lastReadMessageId: MESSAGE_ID_2,
        lastReadAt: DATE_T2,
      });
      mockChatRepo.findReadState.mockResolvedValueOnce(readState);
      mockChatRepo.countUnreadMessages.mockResolvedValueOnce(0);

      const result = await service.getUnreadCount(WORKSPACE_ID, ACTOR_USER_ID);

      expect(result).toEqual({
        chatId: CHAT_ID,
        unreadCount: 0,
        hasUnread: false,
      });
    });

    it("without a read state, counts from when the user joined", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce({
        ...makeMembershipRecord(),
        createdAt: DATE_T3,
      });
      mockChatRepo.getOrCreateChat.mockResolvedValueOnce(makeWorkspaceChat());

      mockChatRepo.findReadState.mockResolvedValueOnce(null);
      mockChatRepo.countUnreadMessages.mockResolvedValueOnce(10);

      const result = await service.getUnreadCount(WORKSPACE_ID, ACTOR_USER_ID);

      expect(result).toEqual({
        chatId: CHAT_ID,
        unreadCount: 10,
        hasUnread: true,
      });

      expect(mockChatRepo.countUnreadMessages).toHaveBeenCalledWith(
        CHAT_ID,
        ACTOR_USER_ID,
        null,
        null,
        DATE_T3,
      );
    });

    it("throws NotFoundError when actor is not a member and does not query unread count (anti-enumeration)", async () => {
      mockMembershipRepo.findMembership.mockResolvedValueOnce(null);

      await expect(
        service.getUnreadCount(WORKSPACE_ID, ACTOR_USER_ID),
      ).rejects.toThrow(NotFoundError);

      expect(mockChatRepo.getOrCreateChat).not.toHaveBeenCalled();
      expect(mockChatRepo.findReadState).not.toHaveBeenCalled();
      expect(mockChatRepo.countUnreadMessages).not.toHaveBeenCalled();
    });
  });
});

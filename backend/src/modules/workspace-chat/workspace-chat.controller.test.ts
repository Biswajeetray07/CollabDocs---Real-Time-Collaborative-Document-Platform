import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import {
  WorkspaceChatController,
  workspaceChatController,
} from "./workspace-chat.controller.js";
import type { WorkspaceChatService } from "./workspace-chat.service.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type {
  WorkspaceChatDTO,
  WorkspaceChatMessageDTO,
  PaginatedWorkspaceChatMessagesDTO,
  WorkspaceChatReadStateDTO,
  WorkspaceChatUnreadDTO,
} from "./workspace-chat.dto.js";
import type {
  GetMessagesQueryInput,
  SendMessageInput,
  AdvanceReadCursorInput,
} from "./workspace-chat.validator.js";

// ─── Test Fixtures & Constants ───────────────────────────────────────────────

const WORKSPACE_ID = "00000000-0000-4000-8000-000000000001";
const ACTOR_USER_ID = "00000000-0000-4000-8000-000000000002";
const MESSAGE_ID = "00000000-0000-4000-8000-000000000010";
const CHAT_ID = "00000000-0000-4000-8000-000000000020";

const DATE_T1 = new Date("2026-10-31T18:00:00.000Z");

const mockChatDTO: WorkspaceChatDTO = {
  id: CHAT_ID,
  workspaceId: WORKSPACE_ID,
  createdAt: DATE_T1,
  updatedAt: DATE_T1,
};

const mockMessageDTO: WorkspaceChatMessageDTO = {
  id: MESSAGE_ID,
  chatId: CHAT_ID,
  sender: {
    id: ACTOR_USER_ID,
    name: "Alice Sender",
  },
  content: "Hello team",
  isDeleted: false,
  deletedAt: null,
  document: null,
  replyTo: null,
  createdAt: DATE_T1,
  updatedAt: DATE_T1,
};

const mockPaginatedDTO: PaginatedWorkspaceChatMessagesDTO = {
  messages: [mockMessageDTO],
  hasMore: false,
  nextCursor: null,
};

const mockReadStateDTO: WorkspaceChatReadStateDTO = {
  id: "read-state-1",
  chatId: CHAT_ID,
  userId: ACTOR_USER_ID,
  lastReadMessageId: MESSAGE_ID,
  lastReadAt: DATE_T1,
  updatedAt: DATE_T1,
};

const mockUnreadDTO: WorkspaceChatUnreadDTO = {
  chatId: CHAT_ID,
  unreadCount: 3,
  hasUnread: true,
};

type MockWorkspaceChatService = {
  getChat: ReturnType<typeof vi.fn>;
  getMessages: ReturnType<typeof vi.fn>;
  sendMessage: ReturnType<typeof vi.fn>;
  deleteMessage: ReturnType<typeof vi.fn>;
  advanceReadCursor: ReturnType<typeof vi.fn>;
  getUnreadCount: ReturnType<typeof vi.fn>;
};

function createMockRequest(overrides: Partial<Request> = {}): Request {
  return {
    user: {
      id: ACTOR_USER_ID,
      email: "actor@example.com",
      name: "Actor User",
      isEmailVerified: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    },
    params: { workspaceId: WORKSPACE_ID },
    query: {},
    body: {},
    ...overrides,
  } as unknown as Request;
}

function createMockResponse(): Response {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
    locals: {},
  } as unknown as Response;
  (res.status as ReturnType<typeof vi.fn>).mockReturnValue(res);
  (res.json as ReturnType<typeof vi.fn>).mockReturnValue(res);
  return res;
}

function createMockNext(): NextFunction {
  return vi.fn() as unknown as NextFunction;
}

// ─── Test Suite ──────────────────────────────────────────────────────────────

describe("WorkspaceChatController", () => {
  let mockService: MockWorkspaceChatService;
  let controller: WorkspaceChatController;
  let req: Request;
  let res: Response;
  let next: NextFunction;

  beforeEach(() => {
    vi.clearAllMocks();

    mockService = {
      getChat: vi.fn(),
      getMessages: vi.fn(),
      sendMessage: vi.fn(),
      deleteMessage: vi.fn(),
      advanceReadCursor: vi.fn(),
      getUnreadCount: vi.fn(),
    };

    controller = new WorkspaceChatController(
      mockService as unknown as WorkspaceChatService,
    );

    req = createMockRequest();
    res = createMockResponse();
    next = createMockNext();
  });

  // ===========================================================================
  // Constructor
  // ===========================================================================

  describe("constructor", () => {
    it("instantiates with default singleton service when no service is passed", () => {
      const defaultController = new WorkspaceChatController();
      expect(defaultController).toBeInstanceOf(WorkspaceChatController);
      expect(workspaceChatController).toBeInstanceOf(WorkspaceChatController);
    });
  });

  // ===========================================================================
  // A. getChat()
  // ===========================================================================

  describe("getChat()", () => {
    it("extracts workspaceId and actorId, calls service, and returns HTTP 200 with chat DTO", async () => {
      mockService.getChat.mockResolvedValueOnce(mockChatDTO);

      await controller.getChat(req as any, res, next);

      expect(mockService.getChat).toHaveBeenCalledTimes(1);
      expect(mockService.getChat).toHaveBeenCalledWith(WORKSPACE_ID, ACTOR_USER_ID);

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockChatDTO,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("forwards service rejection to next(error) without sending response", async () => {
      const serviceError = new Error("Service getChat failed");
      mockService.getChat.mockRejectedValueOnce(serviceError);

      await controller.getChat(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
      expect(res.json).not.toHaveBeenCalled();
    });

    it("throws UnauthorizedError and forwards to next(error) when req.user is missing", async () => {
      req.user = undefined;

      await controller.getChat(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(mockService.getChat).not.toHaveBeenCalled();
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // B. getMessages()
  // ===========================================================================

  describe("getMessages()", () => {
    it("reads validated query from res.locals.query, calls service, and returns HTTP 200 with paginated messages DTO", async () => {
      const validatedQuery: GetMessagesQueryInput = {
        limit: 20,
        cursor: "sample-encoded-cursor",
      };
      res.locals.query = validatedQuery;

      mockService.getMessages.mockResolvedValueOnce(mockPaginatedDTO);

      await controller.getMessages(req as any, res, next);

      expect(mockService.getMessages).toHaveBeenCalledTimes(1);
      expect(mockService.getMessages).toHaveBeenCalledWith(
        WORKSPACE_ID,
        ACTOR_USER_ID,
        validatedQuery,
      );

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockPaginatedDTO,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("falls back to req.query when res.locals.query is undefined", async () => {
      const rawQuery = { limit: 30 } as unknown as GetMessagesQueryInput;
      req.query = rawQuery as any;
      res.locals.query = undefined;

      mockService.getMessages.mockResolvedValueOnce(mockPaginatedDTO);

      await controller.getMessages(req as any, res, next);

      expect(mockService.getMessages).toHaveBeenCalledWith(
        WORKSPACE_ID,
        ACTOR_USER_ID,
        rawQuery,
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("forwards service rejection to next(error) without sending response", async () => {
      const serviceError = new Error("Service getMessages failed");
      mockService.getMessages.mockRejectedValueOnce(serviceError);

      await controller.getMessages(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("throws UnauthorizedError and forwards to next(error) when req.user is missing", async () => {
      req.user = undefined;

      await controller.getMessages(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(mockService.getMessages).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // C. sendMessage()
  // ===========================================================================

  describe("sendMessage()", () => {
    it("reads validated body from res.locals.body, calls service, and returns HTTP 201 Created with message DTO", async () => {
      const validatedBody: SendMessageInput = {
        content: "New chat message content",
        documentId: "doc-id-1",
        replyToMessageId: null,
      };
      res.locals.body = validatedBody;

      mockService.sendMessage.mockResolvedValueOnce(mockMessageDTO);

      await controller.sendMessage(req as any, res, next);

      expect(mockService.sendMessage).toHaveBeenCalledTimes(1);
      expect(mockService.sendMessage).toHaveBeenCalledWith(
        WORKSPACE_ID,
        ACTOR_USER_ID,
        validatedBody,
      );

      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockMessageDTO,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("falls back to req.body when res.locals.body is undefined", async () => {
      const rawBody: SendMessageInput = {
        content: "Fallback body message",
      };
      req.body = rawBody;
      res.locals.body = undefined;

      mockService.sendMessage.mockResolvedValueOnce(mockMessageDTO);

      await controller.sendMessage(req as any, res, next);

      expect(mockService.sendMessage).toHaveBeenCalledWith(
        WORKSPACE_ID,
        ACTOR_USER_ID,
        rawBody,
      );
      expect(res.status).toHaveBeenCalledWith(201);
    });

    it("forwards service rejection to next(error) without sending response", async () => {
      const serviceError = new Error("Service sendMessage failed");
      mockService.sendMessage.mockRejectedValueOnce(serviceError);

      await controller.sendMessage(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("throws UnauthorizedError and forwards to next(error) when req.user is missing", async () => {
      req.user = undefined;

      await controller.sendMessage(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(mockService.sendMessage).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // D. deleteMessage()
  // ===========================================================================

  describe("deleteMessage()", () => {
    it("extracts workspaceId, messageId, and actorId, calls service in correct order, and returns HTTP 200", async () => {
      req.params = {
        workspaceId: WORKSPACE_ID,
        messageId: MESSAGE_ID,
      };

      const deletedDTO: WorkspaceChatMessageDTO = {
        ...mockMessageDTO,
        content: "[This message was deleted]",
        isDeleted: true,
        deletedAt: DATE_T1,
      };
      mockService.deleteMessage.mockResolvedValueOnce(deletedDTO);

      await controller.deleteMessage(req as any, res, next);

      expect(mockService.deleteMessage).toHaveBeenCalledTimes(1);
      expect(mockService.deleteMessage).toHaveBeenCalledWith(
        WORKSPACE_ID,
        MESSAGE_ID,
        ACTOR_USER_ID,
      );

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: deletedDTO,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("forwards service rejection to next(error) without sending response", async () => {
      req.params = {
        workspaceId: WORKSPACE_ID,
        messageId: MESSAGE_ID,
      };
      const serviceError = new Error("Service deleteMessage failed");
      mockService.deleteMessage.mockRejectedValueOnce(serviceError);

      await controller.deleteMessage(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("throws UnauthorizedError and forwards to next(error) when req.user is missing", async () => {
      req.user = undefined;
      req.params = {
        workspaceId: WORKSPACE_ID,
        messageId: MESSAGE_ID,
      };

      await controller.deleteMessage(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(mockService.deleteMessage).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // E. advanceReadCursor()
  // ===========================================================================

  describe("advanceReadCursor()", () => {
    it("reads validated messageId from res.locals.body, calls service, and returns HTTP 200 with read-state DTO", async () => {
      const validatedBody: AdvanceReadCursorInput = {
        messageId: MESSAGE_ID,
      };
      res.locals.body = validatedBody;

      mockService.advanceReadCursor.mockResolvedValueOnce(mockReadStateDTO);

      await controller.advanceReadCursor(req as any, res, next);

      expect(mockService.advanceReadCursor).toHaveBeenCalledTimes(1);
      expect(mockService.advanceReadCursor).toHaveBeenCalledWith(
        WORKSPACE_ID,
        ACTOR_USER_ID,
        MESSAGE_ID,
      );

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockReadStateDTO,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("falls back to req.body when res.locals.body is undefined", async () => {
      const rawBody: AdvanceReadCursorInput = {
        messageId: MESSAGE_ID,
      };
      req.body = rawBody;
      res.locals.body = undefined;

      mockService.advanceReadCursor.mockResolvedValueOnce(mockReadStateDTO);

      await controller.advanceReadCursor(req as any, res, next);

      expect(mockService.advanceReadCursor).toHaveBeenCalledWith(
        WORKSPACE_ID,
        ACTOR_USER_ID,
        MESSAGE_ID,
      );
      expect(res.status).toHaveBeenCalledWith(200);
    });

    it("forwards service rejection to next(error) without sending response", async () => {
      const serviceError = new Error("Service advanceReadCursor failed");
      mockService.advanceReadCursor.mockRejectedValueOnce(serviceError);

      await controller.advanceReadCursor(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("throws UnauthorizedError and forwards to next(error) when req.user is missing", async () => {
      req.user = undefined;

      await controller.advanceReadCursor(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(mockService.advanceReadCursor).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // F. getUnreadCount()
  // ===========================================================================

  describe("getUnreadCount()", () => {
    it("extracts workspaceId and actorId, calls service, and returns HTTP 200 with unread-count DTO", async () => {
      mockService.getUnreadCount.mockResolvedValueOnce(mockUnreadDTO);

      await controller.getUnreadCount(req as any, res, next);

      expect(mockService.getUnreadCount).toHaveBeenCalledTimes(1);
      expect(mockService.getUnreadCount).toHaveBeenCalledWith(
        WORKSPACE_ID,
        ACTOR_USER_ID,
      );

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockUnreadDTO,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("forwards service rejection to next(error) without sending response", async () => {
      const serviceError = new Error("Service getUnreadCount failed");
      mockService.getUnreadCount.mockRejectedValueOnce(serviceError);

      await controller.getUnreadCount(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("throws UnauthorizedError and forwards to next(error) when req.user is missing", async () => {
      req.user = undefined;

      await controller.getUnreadCount(req as any, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(mockService.getUnreadCount).not.toHaveBeenCalled();
    });
  });
});


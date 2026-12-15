import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import app from "../../app.js";
import { signAccessToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { workspaceChatService } from "./workspace-chat.service.js";
import {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
} from "../../errors/app.error.js";
import type {
  WorkspaceChatDTO,
  WorkspaceChatMessageDTO,
  PaginatedWorkspaceChatMessagesDTO,
  WorkspaceChatReadStateDTO,
  WorkspaceChatUnreadDTO,
} from "./workspace-chat.dto.js";

// Mock the Prisma user lookup used by authenticate middleware
vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
    },
    workspace: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
  },
  default: {
    user: {
      findUnique: vi.fn(),
    },
    workspace: {
      findUnique: vi.fn().mockResolvedValue(null),
    },
  },
}));

// Mock the WorkspaceChatService singleton
vi.mock("./workspace-chat.service.js", () => {
  const mockService = {
    getChat: vi.fn(),
    getMessages: vi.fn(),
    sendMessage: vi.fn(),
    deleteMessage: vi.fn(),
    advanceReadCursor: vi.fn(),
    getUnreadCount: vi.fn(),
  };

  return {
    workspaceChatService: mockService,
    WorkspaceChatService: vi.fn().mockImplementation(() => mockService),
  };
});

const mockPrisma = vi.mocked(prisma);
const mockService = vi.mocked(workspaceChatService);

describe("Workspace Chat Routes HTTP Integration Tests", () => {
  let server: http.Server;
  let baseUrl: string;

  const AUTH_USER_ID = "00000000-0000-4000-8000-000000000001";
  const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";
  const CHAT_ID = "00000000-0000-4000-8000-000000000020";
  const MESSAGE_ID = "00000000-0000-4000-8000-000000000030";
  const DOCUMENT_ID = "00000000-0000-4000-8000-000000000040";
  const REPLY_TO_ID = "00000000-0000-4000-8000-000000000050";
  const INVALID_UUID = "not-a-valid-uuid";

  const mockUser = {
    id: AUTH_USER_ID,
    email: "authuser@example.com",
    name: "Auth User",
    isEmailVerified: true,
    tokenVersion: 0,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };

  const DATE_ISO = "2026-10-31T18:00:00.000Z";
  const DATE_OBJ = new Date(DATE_ISO);

  const mockChatDTO: WorkspaceChatDTO = {
    id: CHAT_ID,
    workspaceId: WORKSPACE_ID,
    createdAt: DATE_OBJ,
    updatedAt: DATE_OBJ,
  };

  const mockMessageDTO: WorkspaceChatMessageDTO = {
    id: MESSAGE_ID,
    chatId: CHAT_ID,
    sender: {
      id: AUTH_USER_ID,
      name: "Auth User",
    },
    content: "Hello team",
    isDeleted: false,
    deletedAt: null,
    document: null,
    replyTo: null,
    createdAt: DATE_OBJ,
    updatedAt: DATE_OBJ,
  };

  const mockPaginatedDTO: PaginatedWorkspaceChatMessagesDTO = {
    messages: [mockMessageDTO],
    hasMore: false,
    nextCursor: null,
  };

  const mockDeletedMessageDTO: WorkspaceChatMessageDTO = {
    ...mockMessageDTO,
    content: "[This message was deleted]",
    isDeleted: true,
    deletedAt: new Date("2026-10-31T18:05:00.000Z"),
  };

  const mockReadStateDTO: WorkspaceChatReadStateDTO = {
    id: "00000000-0000-4000-8000-000000000060",
    chatId: CHAT_ID,
    userId: AUTH_USER_ID,
    lastReadMessageId: MESSAGE_ID,
    lastReadAt: DATE_OBJ,
    updatedAt: DATE_OBJ,
  };

  const mockUnreadDTO: WorkspaceChatUnreadDTO = {
    chatId: CHAT_ID,
    unreadCount: 3,
    hasUnread: true,
  };

  let validAuthToken: string;

  beforeAll(async () => {
    validAuthToken = signAccessToken({ userId: AUTH_USER_ID });

    await new Promise<void>((resolve) => {
      server = http.createServer(app);
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    (mockPrisma.user.findUnique as any).mockResolvedValue(mockUser);
  });

  const authHeaders = (token: string = validAuthToken) => ({
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  });

  // =========================================================================
  // 1. Authentication & Route Error Handling
  // =========================================================================
  describe("Authentication & Route Protection", () => {
    it("rejects request when Authorization header is missing (401)", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat`);
      const body = await res.json();

      expect(res.status).toBe(401);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(401);
      expect(body.error.message).toContain("Authorization header is missing");
      expect(mockService.getChat).not.toHaveBeenCalled();
    });

    it("rejects request when Authorization scheme is not Bearer (401)", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat`, {
        headers: {
          Authorization: "Basic dXNlcjpwYXNz",
        },
      });
      const body = await res.json();

      expect(res.status).toBe(401);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(401);
      expect(body.error.message).toContain("Invalid authorization format");
      expect(mockService.getChat).not.toHaveBeenCalled();
    });

    it("rejects request when Bearer token is missing (401)", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat`, {
        headers: {
          Authorization: "Bearer ",
        },
      });
      const body = await res.json();

      expect(res.status).toBe(401);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(401);
      expect(mockService.getChat).not.toHaveBeenCalled();
    });

    it("rejects request with invalid or corrupted JWT token (401)", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat`, {
        headers: {
          Authorization: "Bearer invalid.jwt.payload",
        },
      });
      const body = await res.json();

      expect(res.status).toBe(401);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(401);
      expect(body.error.message).toContain("Invalid or expired access token");
      expect(mockService.getChat).not.toHaveBeenCalled();
    });

    it("rejects request when token user is not found in database (401)", async () => {
      (mockPrisma.user.findUnique as any).mockResolvedValue(null);

      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat`, {
        headers: authHeaders(),
      });
      const body = await res.json();

      expect(res.status).toBe(401);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(401);
      expect(body.error.message).toContain("User no longer exists");
      expect(mockService.getChat).not.toHaveBeenCalled();
    });

    it("ensures all six workspace chat endpoints are protected by authentication", async () => {
      const endpoints: Array<{ method: string; url: string; body?: unknown }> = [
        { method: "GET", url: `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat` },
        { method: "GET", url: `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages` },
        {
          method: "POST",
          url: `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
          body: { content: "Test message" },
        },
        {
          method: "DELETE",
          url: `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages/${MESSAGE_ID}`,
        },
        {
          method: "PUT",
          url: `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/read`,
          body: { messageId: MESSAGE_ID },
        },
        { method: "GET", url: `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/unread` },
      ];

      for (const endpoint of endpoints) {
        const res = await fetch(endpoint.url, {
          method: endpoint.method,
          headers: { "Content-Type": "application/json" },
          body: endpoint.body ? JSON.stringify(endpoint.body) : undefined,
        });

        expect(res.status).toBe(401);
        const json = await res.json();
        expect(json.success).toBe(false);
        expect(json.error.statusCode).toBe(401);
      }

      expect(mockService.getChat).not.toHaveBeenCalled();
      expect(mockService.getMessages).not.toHaveBeenCalled();
      expect(mockService.sendMessage).not.toHaveBeenCalled();
      expect(mockService.deleteMessage).not.toHaveBeenCalled();
      expect(mockService.advanceReadCursor).not.toHaveBeenCalled();
      expect(mockService.getUnreadCount).not.toHaveBeenCalled();
    });

    it("returns 404 for undefined routes under workspace chat", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/nonexistent-subroute`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(404);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(404);
      expect(body.error.message).toContain("Route not found");
    });
  });

  // =========================================================================
  // 2. GET /api/workspaces/:workspaceId/chat
  // =========================================================================
  describe("GET /api/workspaces/:workspaceId/chat", () => {
    it("returns 200 with WorkspaceChatDTO when authenticated and valid workspaceId", async () => {
      mockService.getChat.mockResolvedValue(mockChatDTO);

      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat`, {
        headers: authHeaders(),
      });
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.data.id).toBe(CHAT_ID);
      expect(body.data.workspaceId).toBe(WORKSPACE_ID);
      expect(body.data.createdAt).toBe(DATE_ISO);
      expect(mockService.getChat).toHaveBeenCalledWith(WORKSPACE_ID, AUTH_USER_ID);
    });

    it("returns 400 when workspaceId is not a valid UUID", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/${INVALID_UUID}/chat`, {
        headers: authHeaders(),
      });
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "workspaceId")).toBe(true);
      expect(mockService.getChat).not.toHaveBeenCalled();
    });

    it("propagates 403 ForbiddenError from service when user is not a member", async () => {
      mockService.getChat.mockRejectedValue(
        new ForbiddenError("User is not an active member of this workspace"),
      );

      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat`, {
        headers: authHeaders(),
      });
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(403);
      expect(body.error.message).toBe("User is not an active member of this workspace");
    });

    it("propagates 404 NotFoundError from service when workspace does not exist", async () => {
      mockService.getChat.mockRejectedValue(
        new NotFoundError("Workspace not found"),
      );

      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat`, {
        headers: authHeaders(),
      });
      const body = await res.json();

      expect(res.status).toBe(404);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(404);
      expect(body.error.message).toBe("Workspace not found");
    });
  });

  // =========================================================================
  // 3. GET /api/workspaces/:workspaceId/chat/messages
  // =========================================================================
  describe("GET /api/workspaces/:workspaceId/chat/messages", () => {
    it("returns 200 with default pagination query (limit=30, cursor=undefined)", async () => {
      mockService.getMessages.mockResolvedValue(mockPaginatedDTO);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.data.messages).toHaveLength(1);
      expect(body.data.messages[0].id).toBe(MESSAGE_ID);
      expect(body.data.hasMore).toBe(false);
      expect(mockService.getMessages).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
        {
          limit: 30,
          cursor: undefined,
        },
      );
    });

    it("returns 200 with custom limit and cursor query parameters", async () => {
      mockService.getMessages.mockResolvedValue(mockPaginatedDTO);

      const cursorParam = "message-cursor-value";
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages?limit=15&cursor=${cursorParam}`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(mockService.getMessages).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
        {
          limit: 15,
          cursor: cursorParam,
        },
      );
    });

    it("returns 400 when workspaceId is not a valid UUID", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${INVALID_UUID}/chat/messages`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "workspaceId")).toBe(true);
      expect(mockService.getMessages).not.toHaveBeenCalled();
    });

    it("returns 400 when limit is less than 1 (limit=0)", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages?limit=0`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "limit")).toBe(true);
      expect(mockService.getMessages).not.toHaveBeenCalled();
    });

    it("returns 400 when limit exceeds 50 (limit=51)", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages?limit=51`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "limit")).toBe(true);
      expect(mockService.getMessages).not.toHaveBeenCalled();
    });

    it("returns 400 when limit is not an integer (limit=10.5)", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages?limit=10.5`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "limit")).toBe(true);
      expect(mockService.getMessages).not.toHaveBeenCalled();
    });

    it("returns 400 when limit is non-numeric string (limit=abc)", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages?limit=abc`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "limit")).toBe(true);
      expect(mockService.getMessages).not.toHaveBeenCalled();
    });

    it("propagates 400 BadRequestError from service when cursor format is invalid", async () => {
      mockService.getMessages.mockRejectedValue(
        new BadRequestError("Invalid pagination cursor"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages?cursor=malformed_cursor`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.message).toBe("Invalid pagination cursor");
    });

    it("propagates 403 ForbiddenError from service when non-member requests messages", async () => {
      mockService.getMessages.mockRejectedValue(
        new ForbiddenError("User is not an active member of this workspace"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(403);
      expect(body.error.message).toBe("User is not an active member of this workspace");
    });
  });

  // =========================================================================
  // 4. POST /api/workspaces/:workspaceId/chat/messages
  // =========================================================================
  describe("POST /api/workspaces/:workspaceId/chat/messages", () => {
    it("returns 201 with created message DTO when valid body provided", async () => {
      mockService.sendMessage.mockResolvedValue(mockMessageDTO);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "Hello team",
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(201);
      expect(body.success).toBe(true);
      expect(body.data.id).toBe(MESSAGE_ID);
      expect(body.data.content).toBe("Hello team");
      expect(mockService.sendMessage).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
        {
          content: "Hello team",
        },
      );
    });

    it("RT-03: returns 201 with exactly { success: true, data } where data is the persisted message (same id as the broadcast)", async () => {
      // The service resolves with the DTO of the persisted message; the same DTO is broadcast
      mockService.sendMessage.mockResolvedValue(mockMessageDTO);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({ content: "Hello team" }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(201);
      expect(Object.keys(body).sort()).toEqual(["data", "success"]);
      expect(body.success).toBe(true);
      expect(body.data.id).toBe(MESSAGE_ID);
      // The full DTO, unchanged (dates serialized as ISO strings)
      expect(body.data).toEqual(JSON.parse(JSON.stringify(mockMessageDTO)));
      expect(mockService.sendMessage).toHaveBeenCalledTimes(1);
    });

    it("trims whitespace around message content before passing to service", async () => {
      mockService.sendMessage.mockResolvedValue(mockMessageDTO);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "   Trimmed message content   ",
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(201);
      expect(body.success).toBe(true);
      expect(mockService.sendMessage).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
        {
          content: "Trimmed message content",
        },
      );
    });

    it("returns 201 with documentId and replyToMessageId references", async () => {
      const referencedMessageDTO: WorkspaceChatMessageDTO = {
        ...mockMessageDTO,
        document: { id: DOCUMENT_ID, name: "Spec doc" },
        replyTo: {
          id: REPLY_TO_ID,
          content: "Parent message",
          isDeleted: false,
          sender: { id: AUTH_USER_ID, name: "Auth User" },
        },
      };
      mockService.sendMessage.mockResolvedValue(referencedMessageDTO);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "Look at this doc",
            documentId: DOCUMENT_ID,
            replyToMessageId: REPLY_TO_ID,
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(201);
      expect(body.success).toBe(true);
      expect(body.data.document.id).toBe(DOCUMENT_ID);
      expect(body.data.replyTo.id).toBe(REPLY_TO_ID);
      expect(mockService.sendMessage).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
        {
          content: "Look at this doc",
          documentId: DOCUMENT_ID,
          replyToMessageId: REPLY_TO_ID,
        },
      );
    });

    it("returns 201 with explicit null for documentId and replyToMessageId", async () => {
      mockService.sendMessage.mockResolvedValue(mockMessageDTO);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "Message without refs",
            documentId: null,
            replyToMessageId: null,
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(201);
      expect(body.success).toBe(true);
      expect(mockService.sendMessage).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
        {
          content: "Message without refs",
          documentId: null,
          replyToMessageId: null,
        },
      );
    });

    it("returns 400 when workspaceId is not a valid UUID", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${INVALID_UUID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "Hello",
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "workspaceId")).toBe(true);
      expect(mockService.sendMessage).not.toHaveBeenCalled();
    });

    it("returns 400 when content is empty string", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "",
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "content")).toBe(true);
      expect(mockService.sendMessage).not.toHaveBeenCalled();
    });

    it("returns 400 when content consists entirely of whitespace", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "     ",
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "content")).toBe(true);
      expect(mockService.sendMessage).not.toHaveBeenCalled();
    });

    it("returns 400 when content exceeds 5000 characters", async () => {
      const longContent = "x".repeat(5001);
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: longContent,
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "content")).toBe(true);
      expect(mockService.sendMessage).not.toHaveBeenCalled();
    });

    it("returns 400 when documentId is not a valid UUID", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "Hello",
            documentId: INVALID_UUID,
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "documentId")).toBe(true);
      expect(mockService.sendMessage).not.toHaveBeenCalled();
    });

    it("returns 400 when replyToMessageId is not a valid UUID", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "Hello",
            replyToMessageId: INVALID_UUID,
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "replyToMessageId")).toBe(true);
      expect(mockService.sendMessage).not.toHaveBeenCalled();
    });

    it("returns 400 when extra unrecognized fields are provided (strict schema)", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "Hello",
            unrecognizedField: "disallowed",
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(mockService.sendMessage).not.toHaveBeenCalled();
    });

    it("returns 400 when request body is empty object", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({}),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "content")).toBe(true);
      expect(mockService.sendMessage).not.toHaveBeenCalled();
    });

    it("propagates 403 ForbiddenError from service when non-member posts message", async () => {
      mockService.sendMessage.mockRejectedValue(
        new ForbiddenError("User is not an active member of this workspace"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "Hello forbidden",
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(403);
      expect(body.error.message).toBe("User is not an active member of this workspace");
    });

    it("propagates 404 NotFoundError from service when referenced document or reply does not exist", async () => {
      mockService.sendMessage.mockRejectedValue(
        new NotFoundError("Referenced document does not exist in this workspace"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages`,
        {
          method: "POST",
          headers: authHeaders(),
          body: JSON.stringify({
            content: "Referencing invalid doc",
            documentId: DOCUMENT_ID,
          }),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(404);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(404);
      expect(body.error.message).toBe(
        "Referenced document does not exist in this workspace",
      );
    });
  });

  // =========================================================================
  // 5. DELETE /api/workspaces/:workspaceId/chat/messages/:messageId
  // =========================================================================
  describe("DELETE /api/workspaces/:workspaceId/chat/messages/:messageId", () => {
    it("returns 200 with soft-deleted message DTO on successful deletion", async () => {
      mockService.deleteMessage.mockResolvedValue(mockDeletedMessageDTO);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages/${MESSAGE_ID}`,
        {
          method: "DELETE",
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.data.id).toBe(MESSAGE_ID);
      expect(body.data.isDeleted).toBe(true);
      expect(body.data.content).toBe("[This message was deleted]");
      expect(mockService.deleteMessage).toHaveBeenCalledWith(
        WORKSPACE_ID,
        MESSAGE_ID,
        AUTH_USER_ID,
      );
    });

    it("returns 400 when workspaceId is not a valid UUID", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${INVALID_UUID}/chat/messages/${MESSAGE_ID}`,
        {
          method: "DELETE",
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "workspaceId")).toBe(true);
      expect(mockService.deleteMessage).not.toHaveBeenCalled();
    });

    it("returns 400 when messageId is not a valid UUID", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages/${INVALID_UUID}`,
        {
          method: "DELETE",
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "messageId")).toBe(true);
      expect(mockService.deleteMessage).not.toHaveBeenCalled();
    });

    it("propagates 403 ForbiddenError from service when user lacks delete permission", async () => {
      mockService.deleteMessage.mockRejectedValue(
        new ForbiddenError("You do not have permission to delete this message"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages/${MESSAGE_ID}`,
        {
          method: "DELETE",
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(403);
      expect(body.error.message).toBe(
        "You do not have permission to delete this message",
      );
    });

    it("propagates 404 NotFoundError from service when message does not exist", async () => {
      mockService.deleteMessage.mockRejectedValue(
        new NotFoundError("Message not found"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/messages/${MESSAGE_ID}`,
        {
          method: "DELETE",
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(404);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(404);
      expect(body.error.message).toBe("Message not found");
    });
  });

  // =========================================================================
  // 6. PUT /api/workspaces/:workspaceId/chat/read
  // =========================================================================
  describe("PUT /api/workspaces/:workspaceId/chat/read", () => {
    it("returns 200 with updated read state DTO when valid messageId is provided", async () => {
      mockService.advanceReadCursor.mockResolvedValue(mockReadStateDTO);

      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/read`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({
          messageId: MESSAGE_ID,
        }),
      });
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.data.chatId).toBe(CHAT_ID);
      expect(body.data.userId).toBe(AUTH_USER_ID);
      expect(body.data.lastReadMessageId).toBe(MESSAGE_ID);
      expect(mockService.advanceReadCursor).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
        MESSAGE_ID,
      );
    });

    it("returns 400 when workspaceId is not a valid UUID", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/${INVALID_UUID}/chat/read`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({
          messageId: MESSAGE_ID,
        }),
      });
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "workspaceId")).toBe(true);
      expect(mockService.advanceReadCursor).not.toHaveBeenCalled();
    });

    it("returns 400 when messageId is missing from request body", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/read`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({}),
      });
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "messageId")).toBe(true);
      expect(mockService.advanceReadCursor).not.toHaveBeenCalled();
    });

    it("returns 400 when messageId is not a valid UUID", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/read`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({
          messageId: INVALID_UUID,
        }),
      });
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "messageId")).toBe(true);
      expect(mockService.advanceReadCursor).not.toHaveBeenCalled();
    });

    it("returns 400 when extraneous fields are sent in body (strict schema)", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/read`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({
          messageId: MESSAGE_ID,
          unexpectedKey: "value",
        }),
      });
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(mockService.advanceReadCursor).not.toHaveBeenCalled();
    });

    it("propagates 403 ForbiddenError from service when user is not a member", async () => {
      mockService.advanceReadCursor.mockRejectedValue(
        new ForbiddenError("User is not an active member of this workspace"),
      );

      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/read`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({
          messageId: MESSAGE_ID,
        }),
      });
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(403);
      expect(body.error.message).toBe("User is not an active member of this workspace");
    });

    it("propagates 404 NotFoundError from service when target message does not exist", async () => {
      mockService.advanceReadCursor.mockRejectedValue(
        new NotFoundError("Target message not found in this workspace chat"),
      );

      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/read`, {
        method: "PUT",
        headers: authHeaders(),
        body: JSON.stringify({
          messageId: MESSAGE_ID,
        }),
      });
      const body = await res.json();

      expect(res.status).toBe(404);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(404);
      expect(body.error.message).toBe(
        "Target message not found in this workspace chat",
      );
    });
  });

  // =========================================================================
  // 7. GET /api/workspaces/:workspaceId/chat/unread
  // =========================================================================
  describe("GET /api/workspaces/:workspaceId/chat/unread", () => {
    it("returns 200 with WorkspaceChatUnreadDTO on success", async () => {
      mockService.getUnreadCount.mockResolvedValue(mockUnreadDTO);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/unread`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(200);
      expect(body.success).toBe(true);
      expect(body.data.chatId).toBe(CHAT_ID);
      expect(body.data.unreadCount).toBe(3);
      expect(body.data.hasUnread).toBe(true);
      expect(mockService.getUnreadCount).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
      );
    });

    it("returns 400 when workspaceId is not a valid UUID", async () => {
      const res = await fetch(
        `${baseUrl}/api/workspaces/${INVALID_UUID}/chat/unread`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(400);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(400);
      expect(body.error.details.some((d: any) => d.field === "workspaceId")).toBe(true);
      expect(mockService.getUnreadCount).not.toHaveBeenCalled();
    });

    it("propagates 403 ForbiddenError from service when user is not a member", async () => {
      mockService.getUnreadCount.mockRejectedValue(
        new ForbiddenError("User is not an active member of this workspace"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/unread`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(403);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(403);
      expect(body.error.message).toBe("User is not an active member of this workspace");
    });

    it("propagates 404 NotFoundError from service when workspace does not exist", async () => {
      mockService.getUnreadCount.mockRejectedValue(
        new NotFoundError("Workspace not found"),
      );

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/chat/unread`,
        {
          headers: authHeaders(),
        },
      );
      const body = await res.json();

      expect(res.status).toBe(404);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(404);
      expect(body.error.message).toBe("Workspace not found");
    });
  });
});


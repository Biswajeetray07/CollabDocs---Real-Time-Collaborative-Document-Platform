import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import app from "../../app.js";
import { signAccessToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { commentService } from "./comment.service.js";
import { encodeCommentCursor } from "./comment.pagination.js";
import { ForbiddenError, NotFoundError } from "../../errors/app.error.js";
import { logger } from "../../lib/logger.js";

// API-03C at the HTTP boundary: real routing, authenticate, query validation (including the
// cursor check), controller and error handler. The service is mocked, so these tests pin the
// exact values that reach it; its authorization logic is covered by comment.service.test.ts.
vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("./comment.service.js", () => {
  const mockService = {
    createComment: vi.fn(),
    getComments: vi.fn(),
    updateComment: vi.fn(),
    deleteComment: vi.fn(),
  };
  return {
    commentService: mockService,
    CommentService: vi.fn().mockImplementation(() => mockService),
  };
});

const mockPrisma = vi.mocked(prisma);
const mockService = vi.mocked(commentService);

const AUTH_USER_ID = "00000000-0000-4000-8000-000000000001";
const DOCUMENT_ID = "00000000-0000-4000-8000-000000000050";
const VALID_CURSOR = encodeCommentCursor({
  createdAt: new Date("2026-06-15T12:34:56.789Z"),
  id: "5f0c2a8e-3b1d-4c6e-9a7f-1234567890ab",
});

const mockUser = {
  id: AUTH_USER_ID,
  email: "user@example.com",
  name: "Comment Reader",
  isEmailVerified: true,
  tokenVersion: 0,
  createdAt: new Date(),
};

const page = {
  items: [
    {
      id: "c-2",
      content: "Second",
      authorId: AUTH_USER_ID,
      targetType: "DOCUMENT",
      targetId: DOCUMENT_ID,
      createdAt: "2026-06-15T12:00:02.000Z",
      updatedAt: "2026-06-15T12:00:02.000Z",
    },
  ],
  nextCursor: VALID_CURSOR,
  hasMore: true,
};

let server: http.Server;
let baseUrl: string;
let validToken: string;

function listComments(
  extraQuery = "",
  headers: Record<string, string> = { Authorization: `Bearer ${validToken}` },
) {
  return fetch(
    `${baseUrl}/api/comments?targetType=DOCUMENT&targetId=${DOCUMENT_ID}${extraQuery}`,
    { headers },
  );
}

beforeAll(async () => {
  validToken = signAccessToken({ userId: AUTH_USER_ID });
  await new Promise<void>((resolve) => {
    server = app.listen(0, () => resolve());
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  (mockPrisma.user.findUnique as any).mockResolvedValue(mockUser);
  mockService.getComments.mockResolvedValue(page as any);
});

describe("GET /api/comments — cursor pagination (API-03C)", () => {
  it("defaults to limit 20 and no cursor", async () => {
    const res = await listComments();

    expect(res.status).toBe(200);
    expect(mockService.getComments).toHaveBeenCalledWith(AUTH_USER_ID, {
      targetType: "DOCUMENT",
      targetId: DOCUMENT_ID,
      limit: 20,
    });
    expect(mockService.getComments.mock.calls[0]![1].cursor).toBeUndefined();
  });

  it("returns { items, nextCursor, hasMore } in the standard success envelope", async () => {
    const res = await listComments();

    expect(await res.json()).toEqual({ success: true, data: page });
  });

  it.each([
    ["&limit=1", 1],
    ["&limit=50", 50],
  ])("passes an explicit limit (%s)", async (query, limit) => {
    const res = await listComments(query);

    expect(res.status).toBe(200);
    expect(mockService.getComments).toHaveBeenCalledWith(
      AUTH_USER_ID,
      expect.objectContaining({ limit }),
    );
  });

  it("passes a valid cursor through to the service", async () => {
    const res = await listComments(`&limit=10&cursor=${VALID_CURSOR}`);

    expect(res.status).toBe(200);
    expect(mockService.getComments).toHaveBeenCalledWith(AUTH_USER_ID, {
      targetType: "DOCUMENT",
      targetId: DOCUMENT_ID,
      limit: 10,
      cursor: VALID_CURSOR,
    });
  });

  it.each([
    ["limit=0", "&limit=0"],
    ["limit above 50", "&limit=51"],
    ["a non-integer limit", "&limit=1.5"],
    ["a malformed limit", "&limit=abc"],
  ])("rejects %s with the standard 400 and never calls the service", async (_label, query) => {
    const res = await listComments(query);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.error.message).toBe("Validation failed");
    expect(body.error.details.map((d: { field: string }) => d.field)).toEqual(["limit"]);
    expect(mockService.getComments).not.toHaveBeenCalled();
  });

  it.each([
    ["a malformed cursor", "&cursor=not-a-cursor!"],
    ["an empty cursor", "&cursor="],
    ["a repeated cursor", `&cursor=${VALID_CURSOR}&cursor=${VALID_CURSOR}`],
  ])("rejects %s with 400 Invalid pagination cursor and never calls the service", async (_label, query) => {
    const res = await listComments(query);

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: "Invalid pagination cursor", statusCode: 400 },
    });
    expect(mockService.getComments).not.toHaveBeenCalled();
  });

  it("still rejects unknown query parameters (strict schema unchanged)", async () => {
    const res = await listComments("&page=2");

    expect(res.status).toBe(400);
    expect(mockService.getComments).not.toHaveBeenCalled();
  });

  it("an unauthenticated request keeps the existing 401", async () => {
    const res = await listComments("", {});
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.success).toBe(false);
    expect(mockService.getComments).not.toHaveBeenCalled();
  });

  it.each([
    ["404 for a missing or unreachable document", new NotFoundError("Document not found"), 404],
    ["403 without read access", new ForbiddenError("You do not have permission to view this document"), 403],
  ])("service authorization errors are unchanged: %s", async (_label, error, status) => {
    mockService.getComments.mockRejectedValue(error);

    const res = await listComments();

    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: error.message, statusCode: status },
    });
  });
});

// ─── API-04: comment content length on create and edit ─────────────────────
describe("POST and PATCH /api/comments — content length (API-04)", () => {
  const COMMENT_ID = "00000000-0000-4000-8000-000000000060";
  const TOO_LONG_BODY = {
    success: false,
    error: {
      message: "Validation failed",
      statusCode: 400,
      details: [{ field: "content", message: "Content cannot exceed 5000 characters" }],
    },
  };
  const EMPTY_BODY = {
    success: false,
    error: {
      message: "Validation failed",
      statusCode: 400,
      details: [{ field: "content", message: "Content cannot be empty" }],
    },
  };

  function send(method: "POST" | "PATCH", path: string, body: unknown) {
    return fetch(`${baseUrl}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${validToken}` },
      body: JSON.stringify(body),
    });
  }

  function createComment(content: string) {
    return send("POST", "/api/comments", { content, targetType: "DOCUMENT", targetId: DOCUMENT_ID });
  }

  function editComment(content: string) {
    return send("PATCH", `/api/comments/${COMMENT_ID}`, { content });
  }

  const savedComment = (content: string) => ({
    id: COMMENT_ID,
    content,
    authorId: AUTH_USER_ID,
    targetType: "DOCUMENT",
    targetId: DOCUMENT_ID,
    createdAt: new Date("2026-06-15T12:00:00.000Z"),
    updatedAt: new Date("2026-06-15T12:00:00.000Z"),
  });

  describe("POST /api/comments", () => {
    it("5000 characters reaches the service and returns 201", async () => {
      const content = "a".repeat(5000);
      mockService.createComment.mockResolvedValue(savedComment(content) as any);

      const res = await createComment(content);

      expect(res.status).toBe(201);
      expect(mockService.createComment).toHaveBeenCalledWith(AUTH_USER_ID, {
        content,
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
      });
    });

    it("content within the limit after trimming reaches the service trimmed", async () => {
      const content = "a".repeat(5000);
      mockService.createComment.mockResolvedValue(savedComment(content) as any);

      const res = await createComment(`   ${content}   `);

      expect(res.status).toBe(201);
      expect(mockService.createComment).toHaveBeenCalledWith(
        AUTH_USER_ID,
        expect.objectContaining({ content }),
      );
    });

    it("5001 characters returns 400 and never calls the service", async () => {
      const res = await createComment("a".repeat(5001));

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(TOO_LONG_BODY);
      expect(mockService.createComment).not.toHaveBeenCalled();
    });

    it("whitespace-only content returns 400 and never calls the service", async () => {
      const res = await createComment("   \n\t  ");

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(EMPTY_BODY);
      expect(mockService.createComment).not.toHaveBeenCalled();
    });

    it("a ~600 KB body is still rejected with REL-02's 413 before validation runs", async () => {
      const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);

      try {
        const res = await createComment("a".repeat(600 * 1024));

        expect(res.status).toBe(413);
        expect(await res.json()).toEqual({
          success: false,
          error: { message: "Request body too large", statusCode: 413 },
        });
        expect(mockService.createComment).not.toHaveBeenCalled();
      } finally {
        warn.mockRestore();
      }
    });
  });

  describe("PATCH /api/comments/:id", () => {
    it("5000 characters reaches the service and returns 200", async () => {
      const content = "a".repeat(5000);
      mockService.updateComment.mockResolvedValue(savedComment(content) as any);

      const res = await editComment(content);

      expect(res.status).toBe(200);
      expect(mockService.updateComment).toHaveBeenCalledWith(COMMENT_ID, AUTH_USER_ID, { content });
    });

    it("5001 characters returns 400 and never calls the service", async () => {
      const res = await editComment("a".repeat(5001));

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(TOO_LONG_BODY);
      expect(mockService.updateComment).not.toHaveBeenCalled();
    });

    it("whitespace-only content returns 400 and never calls the service", async () => {
      const res = await editComment("   \n\t  ");

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual(EMPTY_BODY);
      expect(mockService.updateComment).not.toHaveBeenCalled();
    });
  });
});

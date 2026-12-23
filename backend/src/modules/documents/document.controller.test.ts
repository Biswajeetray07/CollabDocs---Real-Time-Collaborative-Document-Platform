import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { DocumentController } from "./document.controller.js";
import { documentService } from "./document.service.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type { PaginatedSharedWithMeDTO } from "./document.dto.js";
import type { ListSharedWithMeQueryInput } from "./document.validator.js";

vi.mock("./document.service.js", () => ({
  documentService: {
    createDocument: vi.fn(),
    listDocuments: vi.fn(),
    getDocument: vi.fn(),
    renameDocument: vi.fn(),
    moveDocument: vi.fn(),
    deleteDocument: vi.fn(),
    getSharedWithMe: vi.fn(),
  },
}));

const mockDocService = vi.mocked(documentService);

const AUTH_USER_ID = "00000000-0000-4000-8000-000000000001";

function createMockRequest(overrides: Partial<Request> = {}): Request {
  return {
    user: {
      id: AUTH_USER_ID,
      email: "test@example.com",
      name: "Test User",
      isEmailVerified: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    },
    params: {},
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

describe("DocumentController - getSharedWithMe", () => {
  let controller: DocumentController;
  let req: Request;
  let res: Response;
  let next: NextFunction;

  const mockPaginatedResult: PaginatedSharedWithMeDTO = {
    documents: [
      {
        documentId: "doc-1",
        workspaceId: "ws-1",
        name: "Shared Q4 Strategy",
        type: "DOCUMENT",
        owner: {
          id: "owner-1",
          name: "Alice Owner",
          email: "alice@example.com",
        },
        sharedBy: {
          id: "sharer-1",
          name: "Bob Sharer",
          email: "bob@example.com",
        },
        permission: "VIEWER",
        sharedAt: new Date("2026-10-10T10:00:00.000Z"),
        updatedAt: new Date("2026-10-15T12:00:00.000Z"),
      },
    ],
    total: 1,
    page: 1,
    limit: 20,
    totalPages: 1,
  };

  beforeEach(() => {
    vi.resetAllMocks();
    controller = new DocumentController();
    req = createMockRequest();
    res = createMockResponse();
    next = createMockNext();
  });

  it("returns 200 with the expected paginated DTO structure", async () => {
    mockDocService.getSharedWithMe.mockResolvedValue(mockPaginatedResult);

    await controller.getSharedWithMe(req, res, next);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith({
      success: true,
      data: mockPaginatedResult,
    });
    expect(next).not.toHaveBeenCalled();
  });

  it("passes authenticated user ID exclusively to documentService", async () => {
    mockDocService.getSharedWithMe.mockResolvedValue(mockPaginatedResult);

    await controller.getSharedWithMe(req, res, next);

    expect(mockDocService.getSharedWithMe).toHaveBeenCalledWith(
      AUTH_USER_ID,
      expect.anything(),
    );
  });

  it("reads validated query parameters from res.locals.query when set by validateQuery middleware", async () => {
    const validatedQuery: ListSharedWithMeQueryInput = {
      page: 2,
      limit: 10,
      search: "strategy",
      sortBy: "updatedAt",
      sortOrder: "asc",
    };
    res.locals.query = validatedQuery;
    mockDocService.getSharedWithMe.mockResolvedValue(mockPaginatedResult);

    await controller.getSharedWithMe(req, res, next);

    expect(mockDocService.getSharedWithMe).toHaveBeenCalledWith(
      AUTH_USER_ID,
      validatedQuery,
    );
  });

  it("parses req.query when res.locals.query is undefined", async () => {
    req.query = {
      page: "2",
      limit: "10",
      search: "  strategy  ",
      sortBy: "updatedAt",
      sortOrder: "asc",
    } as any;

    mockDocService.getSharedWithMe.mockResolvedValue(mockPaginatedResult);

    await controller.getSharedWithMe(req, res, next);

    expect(mockDocService.getSharedWithMe).toHaveBeenCalledWith(
      AUTH_USER_ID,
      {
        page: 2,
        limit: 10,
        search: "strategy",
        sortBy: "updatedAt",
        sortOrder: "asc",
      },
    );
  });

  it("forwards validation errors when fallback query parameters are invalid", async () => {
    req.query = { page: "-1" } as any;

    await controller.getSharedWithMe(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.any(Error));
    expect(mockDocService.getSharedWithMe).not.toHaveBeenCalled();
  });

  it("forwards service errors to next(error) using standard error handling", async () => {
    const serviceError = new Error("Database query failure");
    mockDocService.getSharedWithMe.mockRejectedValue(serviceError);

    await controller.getSharedWithMe(req, res, next);

    expect(next).toHaveBeenCalledWith(serviceError);
    expect(res.status).not.toHaveBeenCalled();
    expect(res.json).not.toHaveBeenCalled();
  });

  it("throws UnauthorizedError and forwards to next() when req.user is missing", async () => {
    (req as any).user = undefined;

    await controller.getSharedWithMe(req, res, next);

    expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
    expect(mockDocService.getSharedWithMe).not.toHaveBeenCalled();
  });
});


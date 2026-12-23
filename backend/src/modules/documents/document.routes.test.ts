import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import app from "../../app.js";
import { signAccessToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { documentService } from "./document.service.js";
import type { PaginatedSharedWithMeDTO } from "./document.dto.js";

// Mock Prisma user and workspace lookup for authenticate and fallback route handlers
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

// Mock documentService
vi.mock("./document.service.js", () => {
  const mockService = {
    createDocument: vi.fn(),
    listDocuments: vi.fn(),
    getDocument: vi.fn(),
    renameDocument: vi.fn(),
    moveDocument: vi.fn(),
    deleteDocument: vi.fn(),
    getSharedWithMe: vi.fn(),
  };

  return {
    documentService: mockService,
    DocumentService: vi.fn().mockImplementation(() => mockService),
  };
});

const mockPrisma = vi.mocked(prisma);
const mockService = vi.mocked(documentService);

describe("Shared With Me HTTP Routes Integration", () => {
  let server: http.Server;
  let baseUrl: string;

  const AUTH_USER_ID = "00000000-0000-4000-8000-000000000001";
  const mockUser = {
    id: AUTH_USER_ID,
    email: "user@example.com",
    name: "Authenticated User",
    isEmailVerified: true,
    tokenVersion: 0,
    createdAt: new Date(),
  };

  let validToken: string;

  const samplePaginatedDTO: PaginatedSharedWithMeDTO = {
    documents: [
      {
        documentId: "doc-uuid-1",
        workspaceId: "workspace-uuid-1",
        name: "Project Plan",
        type: "DOCUMENT",
        owner: {
          id: "owner-uuid-1",
          name: "Owner User",
          email: "owner@example.com",
        },
        sharedBy: {
          id: "sharer-uuid-1",
          name: "Sharer User",
          email: "sharer@example.com",
        },
        permission: "VIEWER",
        sharedAt: new Date("2026-10-01T12:00:00.000Z"),
        updatedAt: new Date("2026-10-15T12:00:00.000Z"),
      },
    ],
    total: 1,
    page: 1,
    limit: 20,
    totalPages: 1,
  };

  beforeAll(async () => {
    validToken = signAccessToken({ userId: AUTH_USER_ID });

    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const address = server.address();
        if (typeof address === "object" && address !== null) {
          baseUrl = `http://127.0.0.1:${address.port}`;
        }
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

  describe("Authentication", () => {
    it("rejects unauthenticated request with 401 Unauthorized", async () => {
      const res = await fetch(`${baseUrl}/api/documents/shared-with-me`);
      const body = await res.json();

      expect(res.status).toBe(401);
      expect(body.success).toBe(false);
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
    });

    it("rejects request with invalid token with 401 Unauthorized", async () => {
      const res = await fetch(`${baseUrl}/api/documents/shared-with-me`, {
        headers: {
          Authorization: "Bearer invalid.jwt.token",
        },
      });
      const body = await res.json();

      expect(res.status).toBe(401);
      expect(body.success).toBe(false);
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
    });
  });

  describe("Successful Listing & Query Parsing", () => {
    it("returns 200 with default pagination when valid token provided", async () => {
      mockService.getSharedWithMe.mockResolvedValue(samplePaginatedDTO);

      const res = await fetch(`${baseUrl}/api/documents/shared-with-me`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      expect(body.data.total).toBe(1);
      expect(body.data.documents[0].documentId).toBe("doc-uuid-1");

      expect(mockService.getSharedWithMe).toHaveBeenCalledWith(
        AUTH_USER_ID,
        expect.objectContaining({
          page: 1,
          limit: 20,
          sortBy: "sharedAt",
          sortOrder: "desc",
        }),
      );
    });

    it("forwards custom search, pagination, and sorting query parameters accurately", async () => {
      mockService.getSharedWithMe.mockResolvedValue(samplePaginatedDTO);

      const res = await fetch(
        `${baseUrl}/api/documents/shared-with-me?page=3&limit=50&search=Product+Roadmap&sortBy=updatedAt&sortOrder=asc`,
        {
          headers: {
            Authorization: `Bearer ${validToken}`,
          },
        },
      );

      expect(res.status).toBe(200);
      expect(mockService.getSharedWithMe).toHaveBeenCalledWith(
        AUTH_USER_ID,
        expect.objectContaining({
          page: 3,
          limit: 50,
          search: "Product Roadmap",
          sortBy: "updatedAt",
          sortOrder: "asc",
        }),
      );
    });
  });

  describe("Query Validation Rejections", () => {
    it("rejects invalid page = 0 with 400 Bad Request", async () => {
      const res = await fetch(`${baseUrl}/api/documents/shared-with-me?page=0`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
    });

    it("rejects negative page with 400 Bad Request", async () => {
      const res = await fetch(`${baseUrl}/api/documents/shared-with-me?page=-2`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
    });

    it("rejects non-numeric page with 400 Bad Request", async () => {
      const res = await fetch(`${baseUrl}/api/documents/shared-with-me?page=abc`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
    });

    it("rejects limit = 0 with 400 Bad Request", async () => {
      const res = await fetch(`${baseUrl}/api/documents/shared-with-me?limit=0`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
    });

    it("rejects limit > 100 with 400 Bad Request", async () => {
      const res = await fetch(`${baseUrl}/api/documents/shared-with-me?limit=101`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
    });

    it("rejects invalid sortBy field with 400 Bad Request", async () => {
      const res = await fetch(
        `${baseUrl}/api/documents/shared-with-me?sortBy=documentTitle`,
        {
          headers: {
            Authorization: `Bearer ${validToken}`,
          },
        },
      );

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
    });

    it("rejects invalid sortOrder direction with 400 Bad Request", async () => {
      const res = await fetch(
        `${baseUrl}/api/documents/shared-with-me?sortOrder=downwards`,
        {
          headers: {
            Authorization: `Bearer ${validToken}`,
          },
        },
      );

      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.success).toBe(false);
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
    });
  });

  describe("Route Shadowing Invariant", () => {
    it("ensures /api/documents/shared-with-me is not shadowed by documentId route parameter", async () => {
      mockService.getSharedWithMe.mockResolvedValue(samplePaginatedDTO);

      const res = await fetch(`${baseUrl}/api/documents/shared-with-me`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.success).toBe(true);
      // Confirms getSharedWithMe handled the request and it was not misinterpreted as a documentId
      expect(mockService.getSharedWithMe).toHaveBeenCalledTimes(1);
    });
  });

  describe("Duplicate Route Audit — Prevention of Unintended Paths", () => {
    const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";

    it("rejects unintended duplicate path /api/documents/documents/shared-with-me with 404", async () => {
      const res = await fetch(`${baseUrl}/api/documents/documents/shared-with-me`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(404);
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
    });

    it("rejects unintended duplicate path /api/workspaces/shared-with-me without serving shared docs", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/shared-with-me`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      // Does not reach getSharedWithMe (hits 404 either via undefined route or workspace lookup)
      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
      expect([400, 404]).toContain(res.status);
    });

    it("rejects unintended duplicate path /api/workspaces/documents/shared-with-me with 404", async () => {
      const res = await fetch(`${baseUrl}/api/workspaces/documents/shared-with-me`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(mockService.getSharedWithMe).not.toHaveBeenCalled();
      expect([400, 404]).toContain(res.status);
    });

    it("rejects workspace document route under /api/documents prefix with 404", async () => {
      const res = await fetch(`${baseUrl}/api/documents/${WORKSPACE_ID}/documents`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(404);
      expect(mockService.listDocuments).not.toHaveBeenCalled();
    });
  });

  describe("Existing Document Endpoints Preservation", () => {
    const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";
    const DOCUMENT_ID = "00000000-0000-4000-8000-000000000020";

    it("preserves GET /api/workspaces/:workspaceId/documents", async () => {
      mockService.listDocuments.mockResolvedValue([]);

      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/documents`, {
        headers: {
          Authorization: `Bearer ${validToken}`,
        },
      });

      expect(res.status).toBe(200);
      expect(mockService.listDocuments).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
        undefined,
      );
    });

    it("preserves POST /api/workspaces/:workspaceId/documents", async () => {
      const createdDoc = {
        id: DOCUMENT_ID,
        workspaceId: WORKSPACE_ID,
        folderId: null,
        name: "New Architecture Plan",
        type: "DOCUMENT" as const,
        createdById: AUTH_USER_ID,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockService.createDocument.mockResolvedValue(createdDoc);

      const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/documents`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${validToken}`,
        },
        body: JSON.stringify({ name: "New Architecture Plan" }),
      });

      expect(res.status).toBe(201);
      expect(mockService.createDocument).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
        { name: "New Architecture Plan" },
      );
    });

    it("preserves GET /api/workspaces/:workspaceId/documents/:documentId", async () => {
      const singleDoc = {
        id: DOCUMENT_ID,
        workspaceId: WORKSPACE_ID,
        folderId: null,
        name: "Existing Doc",
        type: "DOCUMENT" as const,
        createdById: AUTH_USER_ID,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      mockService.getDocument.mockResolvedValue(singleDoc);

      const res = await fetch(
        `${baseUrl}/api/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}`,
        {
          headers: {
            Authorization: `Bearer ${validToken}`,
          },
        },
      );

      expect(res.status).toBe(200);
      expect(mockService.getDocument).toHaveBeenCalledWith(
        WORKSPACE_ID,
        AUTH_USER_ID,
        DOCUMENT_ID,
      );
    });
  });

  // ─── API-02: list query contract ─────────────────────────────────────────────
  describe("GET /api/workspaces/:workspaceId/documents — folderId query (API-02)", () => {
    const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";
    const FOLDER_ID = "00000000-0000-4000-8000-000000000030";
    const VALIDATION_MESSAGE = 'folderId must be "root" or a valid folder ID';

    function listDocuments(query: string, headers: Record<string, string> = { Authorization: `Bearer ${validToken}` }) {
      return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/documents${query}`, { headers });
    }

    beforeEach(() => {
      mockService.listDocuments.mockResolvedValue([]);
    });

    it("omitted folderId lists all documents (service receives undefined)", async () => {
      const res = await listDocuments("");

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, data: [] });
      expect(mockService.listDocuments).toHaveBeenCalledWith(WORKSPACE_ID, AUTH_USER_ID, undefined);
    });

    it("folderId=root lists root-level documents (service receives null)", async () => {
      const res = await listDocuments("?folderId=root");

      expect(res.status).toBe(200);
      expect(mockService.listDocuments).toHaveBeenCalledWith(WORKSPACE_ID, AUTH_USER_ID, null);
    });

    it("a valid UUID lists that folder's documents (service receives the UUID)", async () => {
      const res = await listDocuments(`?folderId=${FOLDER_ID}`);

      expect(res.status).toBe(200);
      expect(mockService.listDocuments).toHaveBeenCalledWith(WORKSPACE_ID, AUTH_USER_ID, FOLDER_ID);
    });

    it("ignores unrelated query parameters", async () => {
      const res = await listDocuments("?folderId=root&_=1700000000000&sort=name");

      expect(res.status).toBe(200);
      expect(mockService.listDocuments).toHaveBeenCalledWith(WORKSPACE_ID, AUTH_USER_ID, null);
    });

    it.each([
      ["the string null", "?folderId=null"],
      ["an empty value", "?folderId="],
      ["a malformed UUID", "?folderId=not-a-uuid"],
      ["incorrect sentinel casing (ROOT)", "?folderId=ROOT"],
      ["incorrect sentinel casing (Root)", "?folderId=Root"],
      ["a repeated parameter", `?folderId=${FOLDER_ID}&folderId=${FOLDER_ID}`],
    ])("rejects %s with the standard 400 and never calls the service", async (_label, query) => {
      const res = await listDocuments(query);

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        success: false,
        error: {
          message: "Validation failed",
          statusCode: 400,
          details: [{ field: "folderId", message: VALIDATION_MESSAGE }],
        },
      });
      expect(mockService.listDocuments).not.toHaveBeenCalled();
    });

    it("an unauthenticated request keeps the existing 401, before query validation", async () => {
      const res = await listDocuments("?folderId=null", {});
      const body = await res.json();

      expect(res.status).toBe(401);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(401);
      expect(mockService.listDocuments).not.toHaveBeenCalled();
    });
  });
});


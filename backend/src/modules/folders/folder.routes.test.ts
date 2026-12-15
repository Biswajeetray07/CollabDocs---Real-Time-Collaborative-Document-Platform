import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import http from "node:http";
import app from "../../app.js";
import { signAccessToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { folderService } from "./folder.service.js";
import { ConflictError, NotFoundError } from "../../errors/app.error.js";

// Mock Prisma user lookup for authenticate middleware
vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
    },
  },
  default: {
    user: {
      findUnique: vi.fn(),
    },
  },
}));

// Mock folderService
vi.mock("./folder.service.js", () => {
  const mockService = {
    createFolder: vi.fn(),
    listFolders: vi.fn(),
    getFolder: vi.fn(),
    renameFolder: vi.fn(),
    moveFolder: vi.fn(),
    deleteFolder: vi.fn(),
  };

  return {
    folderService: mockService,
    FolderService: vi.fn().mockImplementation(() => mockService),
  };
});

const mockPrisma = vi.mocked(prisma);
const mockService = vi.mocked(folderService);

describe("Folder Routes Integration - Duplicate Handling", () => {
  let server: http.Server;
  let baseUrl: string;

  const AUTH_USER_ID = "00000000-0000-4000-8000-000000000001";
  const WORKSPACE_ID = "00000000-0000-4000-8000-000000000010";
  const FOLDER_ID = "00000000-0000-4000-8000-000000000020";

  const mockUser = {
    id: AUTH_USER_ID,
    email: "user@example.com",
    name: "Folder User",
    isEmailVerified: true,
    tokenVersion: 0,
    createdAt: new Date(),
  };

  let validToken: string;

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

  it("POST /api/workspaces/:workspaceId/folders returns 409 Conflict when name is duplicate", async () => {
    mockService.createFolder.mockRejectedValue(
      new ConflictError("A folder with this name already exists in this location"),
    );

    const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/folders`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${validToken}`,
      },
      body: JSON.stringify({ name: "Documents" }),
    });

    const data = await res.json();
    expect(res.status).toBe(409);
    expect(data.success).toBe(false);
    expect(data.error.statusCode).toBe(409);
    expect(data.error.message).toBe("A folder with this name already exists in this location");
  });

  it("PATCH /api/workspaces/:workspaceId/folders/:folderId returns 409 Conflict when renamed name duplicates", async () => {
    mockService.renameFolder.mockRejectedValue(
      new ConflictError("A folder with this name already exists in this location"),
    );

    const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/folders/${FOLDER_ID}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${validToken}`,
      },
      body: JSON.stringify({ name: "Existing Name" }),
    });

    const data = await res.json();
    expect(res.status).toBe(409);
    expect(data.success).toBe(false);
    expect(data.error.statusCode).toBe(409);
    expect(data.error.message).toBe("A folder with this name already exists in this location");
  });

  it("PATCH /api/workspaces/:workspaceId/folders/:folderId/move returns 409 Conflict when target location already has same name", async () => {
    mockService.moveFolder.mockRejectedValue(
      new ConflictError("A folder with this name already exists in this location"),
    );

    const res = await fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/folders/${FOLDER_ID}/move`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${validToken}`,
      },
      body: JSON.stringify({ parentFolderId: null }),
    });

    const data = await res.json();
    expect(res.status).toBe(409);
    expect(data.success).toBe(false);
    expect(data.error.statusCode).toBe(409);
  });

  // ─── API-02: list query contract ─────────────────────────────────────────────
  describe("GET /api/workspaces/:workspaceId/folders — parentFolderId query (API-02)", () => {
    const VALIDATION_MESSAGE = 'parentFolderId must be "root" or a valid folder ID';

    function listFolders(query: string, headers: Record<string, string> = { Authorization: `Bearer ${validToken}` }) {
      return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/folders${query}`, { headers });
    }

    beforeEach(() => {
      mockService.listFolders.mockResolvedValue([]);
    });

    it("omitted parentFolderId lists all folders (service receives undefined)", async () => {
      const res = await listFolders("");

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ success: true, data: [] });
      expect(mockService.listFolders).toHaveBeenCalledWith(WORKSPACE_ID, AUTH_USER_ID, undefined);
    });

    it("parentFolderId=root lists root-level folders (service receives null)", async () => {
      const res = await listFolders("?parentFolderId=root");

      expect(res.status).toBe(200);
      expect(mockService.listFolders).toHaveBeenCalledWith(WORKSPACE_ID, AUTH_USER_ID, null);
    });

    it("a valid UUID lists that folder's children (service receives the UUID)", async () => {
      const res = await listFolders(`?parentFolderId=${FOLDER_ID}`);

      expect(res.status).toBe(200);
      expect(mockService.listFolders).toHaveBeenCalledWith(WORKSPACE_ID, AUTH_USER_ID, FOLDER_ID);
    });

    it("ignores unrelated query parameters", async () => {
      const res = await listFolders("?parentFolderId=root&_=1700000000000&sort=name");

      expect(res.status).toBe(200);
      expect(mockService.listFolders).toHaveBeenCalledWith(WORKSPACE_ID, AUTH_USER_ID, null);
    });

    it.each([
      ["the string null", "?parentFolderId=null"],
      ["an empty value", "?parentFolderId="],
      ["a malformed UUID", "?parentFolderId=not-a-uuid"],
      ["incorrect sentinel casing (ROOT)", "?parentFolderId=ROOT"],
      ["incorrect sentinel casing (Root)", "?parentFolderId=Root"],
      ["a repeated parameter", `?parentFolderId=${FOLDER_ID}&parentFolderId=${FOLDER_ID}`],
    ])("rejects %s with the standard 400 and never calls the service", async (_label, query) => {
      const res = await listFolders(query);

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        success: false,
        error: {
          message: "Validation failed",
          statusCode: 400,
          details: [{ field: "parentFolderId", message: VALIDATION_MESSAGE }],
        },
      });
      expect(mockService.listFolders).not.toHaveBeenCalled();
    });

    it("an unauthenticated request keeps the existing 401, before query validation", async () => {
      const res = await listFolders("?parentFolderId=null", {});
      const body = await res.json();

      expect(res.status).toBe(401);
      expect(body.success).toBe(false);
      expect(body.error.statusCode).toBe(401);
      expect(mockService.listFolders).not.toHaveBeenCalled();
    });
  });
});

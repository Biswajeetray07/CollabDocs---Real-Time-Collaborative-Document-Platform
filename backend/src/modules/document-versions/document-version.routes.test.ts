import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import type { AddressInfo } from "node:net";
import app from "../../app.js";
import { signAccessToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { documentVersionService } from "./document-version.service.js";
import { ForbiddenError, NotFoundError } from "../../errors/app.error.js";

// API-03A at the HTTP boundary: real routing, authenticate, param/query validation, controller
// and error handler. The service is mocked, so these tests pin exactly which pagination values
// reach it; its authorization logic is covered by the service unit and integration tests.
vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("./document-version.service.js", () => {
  const mockService = {
    createVersion: vi.fn(),
    listVersions: vi.fn(),
    getVersionByNumber: vi.fn(),
    restoreVersion: vi.fn(),
    deleteVersion: vi.fn(),
  };
  return {
    documentVersionService: mockService,
    DocumentVersionService: vi.fn().mockImplementation(() => mockService),
  };
});

const mockPrisma = vi.mocked(prisma);
const mockService = vi.mocked(documentVersionService);

const AUTH_USER_ID = "00000000-0000-4000-8000-000000000001";
const DOCUMENT_ID = "00000000-0000-4000-8000-000000000040";

const mockUser = {
  id: AUTH_USER_ID,
  email: "user@example.com",
  name: "Version Reader",
  isEmailVerified: true,
  tokenVersion: 0,
  createdAt: new Date(),
};

const summaries = [
  {
    id: "version-2",
    documentId: DOCUMENT_ID,
    versionNumber: 2,
    createdById: AUTH_USER_ID,
    createdAt: "2026-11-01T10:00:00.000Z",
  },
  {
    id: "version-1",
    documentId: DOCUMENT_ID,
    versionNumber: 1,
    createdById: AUTH_USER_ID,
    createdAt: "2026-11-01T09:00:00.000Z",
  },
];

let server: http.Server;
let baseUrl: string;
let validToken: string;

function listVersions(query = "", headers: Record<string, string> = { Authorization: `Bearer ${validToken}` }) {
  return fetch(`${baseUrl}/api/documents/${DOCUMENT_ID}/versions${query}`, { headers });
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
  mockService.listVersions.mockResolvedValue(summaries as any);
});

describe("GET /api/documents/:documentId/versions — pagination defaults (API-03A)", () => {
  it("a request without pagination parameters reaches the service with { limit: 20, offset: 0 }", async () => {
    const res = await listVersions();

    expect(res.status).toBe(200);
    expect(mockService.listVersions).toHaveBeenCalledWith(DOCUMENT_ID, AUTH_USER_ID, {
      limit: 20,
      offset: 0,
    });
  });

  it("keeps the existing bare-array response", async () => {
    const res = await listVersions();

    expect(await res.json()).toEqual({ success: true, data: summaries });
  });

  it.each([
    ["?limit=5&offset=10", { limit: 5, offset: 10 }],
    ["?limit=100", { limit: 100, offset: 0 }],
    ["?offset=40", { limit: 20, offset: 40 }],
  ])("explicit pagination %s reaches the service as %j", async (query, expected) => {
    const res = await listVersions(query);

    expect(res.status).toBe(200);
    expect(mockService.listVersions).toHaveBeenCalledWith(DOCUMENT_ID, AUTH_USER_ID, expected);
  });

  it.each([
    ["limit=0", "?limit=0", "limit"],
    ["a negative limit", "?limit=-1", "limit"],
    ["limit above 100", "?limit=101", "limit"],
    ["a non-integer limit", "?limit=1.5", "limit"],
    ["a malformed limit", "?limit=abc", "limit"],
    ["a negative offset", "?offset=-1", "offset"],
    ["a malformed offset", "?offset=abc", "offset"],
  ])("rejects %s with the standard 400 and never calls the service", async (_label, query, field) => {
    const res = await listVersions(query);
    const body = await res.json();

    expect(res.status).toBe(400);
    expect(body.success).toBe(false);
    expect(body.error.message).toBe("Validation failed");
    expect(body.error.details.map((d: { field: string }) => d.field)).toEqual([field]);
    expect(mockService.listVersions).not.toHaveBeenCalled();
  });

  it("an unauthenticated request keeps the existing 401", async () => {
    const res = await listVersions("", {});
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.success).toBe(false);
    expect(mockService.listVersions).not.toHaveBeenCalled();
  });

  it("an invalid document ID keeps the existing 400 before the service", async () => {
    const res = await fetch(`${baseUrl}/api/documents/not-a-uuid/versions`, {
      headers: { Authorization: `Bearer ${validToken}` },
    });

    expect(res.status).toBe(400);
    expect(mockService.listVersions).not.toHaveBeenCalled();
  });

  it.each([
    ["404 for a missing or unreachable document", new NotFoundError("Document not found"), 404],
    ["403 without read access", new ForbiddenError("You do not have permission to view this document"), 403],
  ])("authorization errors from the service are unchanged: %s", async (_label, error, status) => {
    mockService.listVersions.mockRejectedValue(error);

    const res = await listVersions();

    expect(res.status).toBe(status);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: error.message, statusCode: status },
    });
  });
});

describe("DELETE /api/documents/:documentId/versions/:versionNumber", () => {
  function deleteVersion(versionNumber: string, headers: Record<string, string> = { Authorization: `Bearer ${validToken}` }) {
    return fetch(`${baseUrl}/api/documents/${DOCUMENT_ID}/versions/${versionNumber}`, {
      method: "DELETE",
      headers,
    });
  }

  it("passes the parsed version number to the service and returns what was deleted", async () => {
    const deleted = { versionNumber: 3, kind: "MANUAL", name: "Final draft" };
    mockService.deleteVersion.mockResolvedValue(deleted as never);

    const res = await deleteVersion("3");

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, data: deleted });
    expect(mockService.deleteVersion).toHaveBeenCalledWith(DOCUMENT_ID, 3, AUTH_USER_ID);
  });

  it("rejects a malformed version number with 400 before the service", async () => {
    const res = await deleteVersion("abc");

    expect(res.status).toBe(400);
    expect(mockService.deleteVersion).not.toHaveBeenCalled();
  });

  it("requires authentication", async () => {
    const res = await deleteVersion("3", {});

    expect(res.status).toBe(401);
    expect(mockService.deleteVersion).not.toHaveBeenCalled();
  });

  it("passes a 403 from the service through unchanged", async () => {
    const error = new ForbiddenError("Only workspace owners and admins can delete versions");
    mockService.deleteVersion.mockRejectedValue(error);

    const res = await deleteVersion("3");

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: error.message, statusCode: 403 },
    });
  });
});

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { documentAccessRepository } from "./document-access.repository.js";
import { documentRepository } from "../documents/document.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";

// GET .../access/me at the HTTP boundary: real routes, authenticate, controller and the
// central resolver. Only persistence is mocked.
vi.mock("../../lib/prisma.js", () => {
  const client = { user: { findUnique: vi.fn() } };
  return { prisma: client, default: client };
});

vi.mock("./document-access.repository.js", () => ({
  DocumentAccessRepository: vi.fn(),
  documentAccessRepository: { findByDocumentAndUser: vi.fn() },
}));

vi.mock("../documents/document.repository.js", () => ({
  DocumentRepository: vi.fn(),
  documentRepository: { findById: vi.fn() },
}));

vi.mock("../memberships/membership.repository.js", () => ({
  MembershipRepository: vi.fn(),
  membershipRepository: { findMembership: vi.fn() },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockDocAccessRepo = vi.mocked(documentAccessRepository);
const mockDocRepo = vi.mocked(documentRepository);
const mockMemberRepo = vi.mocked(membershipRepository);

const ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DOCUMENT_ID = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-12-18T09:00:00.000Z");

type WsRole = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
type DocRole = "VIEWER" | "COMMENTER" | "EDITOR";

function arrange(workspaceRole: WsRole | null, overrideRole: DocRole | null = null) {
  mockMemberRepo.findMembership.mockResolvedValue(
    workspaceRole
      ? ({
          id: "mem-actor",
          workspaceId: WORKSPACE_ID,
          userId: ACTOR_ID,
          role: workspaceRole,
          createdAt: NOW,
          updatedAt: NOW,
        } as any)
      : null,
  );
  mockDocRepo.findById.mockResolvedValue({
    id: DOCUMENT_ID,
    workspaceId: WORKSPACE_ID,
    folderId: null,
    name: "Plan",
    createdById: ACTOR_ID,
    createdAt: NOW,
    updatedAt: NOW,
  } as any);
  mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
    overrideRole
      ? ({
          id: "access-actor",
          documentId: DOCUMENT_ID,
          userId: ACTOR_ID,
          role: overrideRole,
          sharedById: null,
          createdAt: NOW,
          updatedAt: NOW,
        } as any)
      : null,
  );
}

let server: http.Server;
let baseUrl: string;

function getMyAccess() {
  return fetch(
    `${baseUrl}/api/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}/access/me`,
    { headers: { Authorization: `Bearer ${signAccessToken({ userId: ACTOR_ID, tv: 0 })}` } },
  );
}

beforeAll(async () => {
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
  mockFindUser.mockResolvedValue({
    id: ACTOR_ID,
    email: "actor@example.com",
    name: "Actor",
    isEmailVerified: true,
    createdAt: NOW,
    tokenVersion: 0,
  });
});

const NOTHING = {
  canRead: true,
  canComment: false,
  canEdit: false,
  canShare: false,
  canManageAccess: false,
  canRename: false,
  canMove: false,
  canDelete: false,
};

describe("GET /api/workspaces/:workspaceId/documents/:documentId/access/me", () => {
  it.each(["OWNER", "ADMIN"] as const)(
    "%s gets administrator access, even with a dormant override",
    async (role) => {
      arrange(role, "VIEWER");

      const res = await getMyAccess();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        data: {
          workspaceRole: role,
          documentRole: null,
          effectiveAccess: "ADMINISTRATOR",
          accessSource: "WORKSPACE",
          canRead: true,
          canComment: true,
          canEdit: true,
          canShare: true,
          canManageAccess: true,
          canRename: true,
          canMove: true,
          canDelete: true,
        },
      });
    },
  );

  it("workspace EDITOR without an override can edit, share, rename, move and delete", async () => {
    arrange("EDITOR");

    const res = await getMyAccess();

    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      workspaceRole: "EDITOR",
      documentRole: null,
      effectiveAccess: "EDITOR",
      accessSource: "WORKSPACE",
      canRead: true,
      canComment: true,
      canEdit: true,
      canShare: true,
      canManageAccess: false,
      canRename: true,
      canMove: true,
      canDelete: true,
    });
  });

  it("workspace EDITOR restricted to VIEWER on this document can only read", async () => {
    arrange("EDITOR", "VIEWER");

    const res = await getMyAccess();

    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      workspaceRole: "EDITOR",
      documentRole: "VIEWER",
      effectiveAccess: "VIEWER",
      accessSource: "DOCUMENT",
      ...NOTHING,
    });
  });

  it("workspace VIEWER given COMMENTER can comment but not edit", async () => {
    arrange("VIEWER", "COMMENTER");

    const res = await getMyAccess();

    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      workspaceRole: "VIEWER",
      documentRole: "COMMENTER",
      effectiveAccess: "COMMENTER",
      accessSource: "DOCUMENT",
      ...NOTHING,
      canComment: true,
    });
  });

  it("workspace VIEWER given EDITOR can edit, rename and share, but not move or delete", async () => {
    arrange("VIEWER", "EDITOR");

    const res = await getMyAccess();

    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      workspaceRole: "VIEWER",
      documentRole: "EDITOR",
      effectiveAccess: "EDITOR",
      accessSource: "DOCUMENT",
      canRead: true,
      canComment: true,
      canEdit: true,
      canShare: true,
      canManageAccess: false,
      canRename: true,
      canMove: false,
      canDelete: false,
    });
  });

  it("workspace VIEWER without an override can only read", async () => {
    arrange("VIEWER");

    const res = await getMyAccess();

    expect(res.status).toBe(200);
    expect((await res.json()).data).toEqual({
      workspaceRole: "VIEWER",
      documentRole: null,
      effectiveAccess: "VIEWER",
      accessSource: "WORKSPACE",
      ...NOTHING,
    });
  });

  it("non-member gets 404 Workspace not found", async () => {
    arrange(null);

    const res = await getMyAccess();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: "Workspace not found", statusCode: 404 },
    });
    expect(mockDocRepo.findById).not.toHaveBeenCalled();
  });

  it("missing document (or one in another workspace) gets 404 Document not found", async () => {
    arrange("OWNER");
    mockDocRepo.findById.mockResolvedValue(null);

    const res = await getMyAccess();

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      success: false,
      error: { message: "Document not found", statusCode: 404 },
    });
  });

  it("requires authentication", async () => {
    const res = await fetch(
      `${baseUrl}/api/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}/access/me`,
    );

    expect(res.status).toBe(401);
    expect(mockMemberRepo.findMembership).not.toHaveBeenCalled();
  });
});

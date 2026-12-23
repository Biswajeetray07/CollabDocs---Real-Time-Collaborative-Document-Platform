import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { documentRepository } from "./document.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { documentAccessRepository } from "../document-access/document-access.repository.js";
import { commentRepository } from "../comments/comment.repository.js";

// AUTHZ-01 at the HTTP boundary: real routes, validators, authenticate, controller,
// DocumentService and DocumentAccessService resolver. Only persistence is mocked.
const fakeTx = { _isTx: true };

vi.mock("../../lib/prisma.js", () => {
  const client = {
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(fakeTx)),
  };
  return { prisma: client, default: client };
});

vi.mock("./document.repository.js", () => ({
  DocumentRepository: vi.fn(),
  documentRepository: {
    findById: vi.fn(),
    // Unset: resolves undefined, i.e. the name is free in that location
    findByNameInLocation: vi.fn(),
    update: vi.fn(),
    moveDocument: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../memberships/membership.repository.js", () => ({
  MembershipRepository: vi.fn(),
  membershipRepository: { findMembership: vi.fn() },
}));

vi.mock("../document-access/document-access.repository.js", () => ({
  DocumentAccessRepository: vi.fn(),
  documentAccessRepository: { findByDocumentAndUser: vi.fn() },
}));

vi.mock("../comments/comment.repository.js", () => ({
  CommentRepository: vi.fn(),
  commentRepository: { deleteByTarget: vi.fn() },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockDocRepo = vi.mocked(documentRepository);
const mockMemberRepo = vi.mocked(membershipRepository);
const mockDocAccessRepo = vi.mocked(documentAccessRepository);
const mockCommentRepo = vi.mocked(commentRepository);

const ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const DOCUMENT_ID = "22222222-2222-4222-8222-222222222222";
const NOW = new Date("2026-10-01T09:00:00.000Z");

type WsRole = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
type DocRole = "VIEWER" | "COMMENTER" | "EDITOR";

function makeDocument(overrides: Record<string, unknown> = {}) {
  return {
    id: DOCUMENT_ID,
    workspaceId: WORKSPACE_ID,
    folderId: null,
    name: "Plan",
    createdById: ACTOR_ID,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function arrangeAccess(workspaceRole: WsRole, overrideRole: DocRole | null) {
  mockMemberRepo.findMembership.mockResolvedValue({
    id: "mem-actor",
    workspaceId: WORKSPACE_ID,
    userId: ACTOR_ID,
    role: workspaceRole,
    createdAt: NOW,
    updatedAt: NOW,
    user: { id: ACTOR_ID, email: "actor@example.com", name: "Actor" },
  } as any);
  mockDocRepo.findById.mockResolvedValue(makeDocument() as any);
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
  mockDocRepo.update.mockResolvedValue(makeDocument({ name: "Renamed" }) as any);
  mockDocRepo.moveDocument.mockResolvedValue(makeDocument({ folderId: null }) as any);
  mockDocRepo.delete.mockResolvedValue(true);
  mockCommentRepo.deleteByTarget.mockResolvedValue(0);
}

let server: http.Server;
let baseUrl: string;

function request(method: "PATCH" | "DELETE", suffix: string, body?: unknown) {
  return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}${suffix}`, {
    method,
    headers: {
      Authorization: `Bearer ${signAccessToken({ userId: ACTOR_ID, tv: 0 })}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

const rename = () => request("PATCH", "", { name: "Renamed" });
const move = () => request("PATCH", "/move", { folderId: null });
const remove = () => request("DELETE", "");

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

async function expectForbidden(res: Response, message: string) {
  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ success: false, error: { message, statusCode: 403 } });
}

describe("Document metadata authorization over HTTP (AUTHZ-01)", () => {
  it("workspace EDITOR restricted to document VIEWER gets 403 for rename, move and delete", async () => {
    arrangeAccess("EDITOR", "VIEWER");

    await expectForbidden(await rename(), "You do not have permission to rename this document");
    await expectForbidden(await move(), "You do not have permission to move this document");
    await expectForbidden(await remove(), "You do not have permission to delete this document");

    expect(mockDocRepo.update).not.toHaveBeenCalled();
    expect(mockDocRepo.moveDocument).not.toHaveBeenCalled();
    expect(mockDocRepo.delete).not.toHaveBeenCalled();
  });

  it("workspace VIEWER with a document EDITOR grant can rename but gets 403 for move and delete", async () => {
    arrangeAccess("VIEWER", "EDITOR");

    const renamed = await rename();
    expect(renamed.status).toBe(200);
    expect((await renamed.json()).data.name).toBe("Renamed");

    await expectForbidden(await move(), "You do not have permission to move this document");
    await expectForbidden(await remove(), "You do not have permission to delete this document");
    expect(mockDocRepo.moveDocument).not.toHaveBeenCalled();
    expect(mockDocRepo.delete).not.toHaveBeenCalled();
  });

  it.each(["OWNER", "ADMIN"] as const)(
    "%s keeps full authority even with a dormant restrictive override",
    async (role) => {
      arrangeAccess(role, "VIEWER");

      expect((await rename()).status).toBe(200);
      expect((await move()).status).toBe(200);
      const deleted = await remove();
      expect(deleted.status).toBe(200);
      expect(await deleted.json()).toEqual({
        success: true,
        data: { message: "Document deleted successfully" },
      });
    },
  );
});

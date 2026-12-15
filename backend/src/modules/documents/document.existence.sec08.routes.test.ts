import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { documentRepository } from "./document.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { documentAccessRepository } from "../document-access/document-access.repository.js";
import { commentRepository } from "../comments/comment.repository.js";
import { documentContentRepository } from "../document-content/document-content.repository.js";
import { documentVersionRepository } from "../document-versions/document-version.repository.js";

// SEC-08 at the HTTP boundary: real routes, validators, authenticate, controllers, services,
// DocumentAccessService resolver and error middleware. Persistence is replaced by a tiny
// in-memory model whose membership-scoped lookup behaves like the real query: a document is
// returned only if it exists AND the caller is a member of its workspace.
vi.mock("../../lib/prisma.js", () => {
  const client = {
    user: { findUnique: vi.fn() },
    // createComment runs in a transaction (DATA-08); the repositories are mocked, so the
    // transaction client is only passed through.
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback({})),
  };
  return { prisma: client, default: client };
});

vi.mock("./document.repository.js", () => ({
  DocumentRepository: vi.fn(),
  documentRepository: {
    findByIdForMember: vi.fn(),
    findById: vi.fn(),
    lockByIdForMemberForKeyShare: vi.fn(),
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
  commentRepository: {
    create: vi.fn(),
    findPageByTarget: vi.fn(),
    findById: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../document-content/document-content.repository.js", () => ({
  DocumentContentRepository: vi.fn(),
  documentContentRepository: {
    getOrCreate: vi.fn(),
    updateWithRevision: vi.fn(),
    findByDocumentId: vi.fn(),
  },
}));

vi.mock("../document-versions/document-version.repository.js", () => ({
  DocumentVersionRepository: vi.fn(),
  documentVersionRepository: {
    listVersions: vi.fn(),
    findByVersionNumber: vi.fn(),
    findLatestByDocumentId: vi.fn(),
    createVersion: vi.fn(),
    restoreVersion: vi.fn(),
  },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockDocRepo = vi.mocked(documentRepository);
const mockMemberRepo = vi.mocked(membershipRepository);
const mockDocAccessRepo = vi.mocked(documentAccessRepository);
const mockCommentRepo = vi.mocked(commentRepository);
const mockContentRepo = vi.mocked(documentContentRepository);
const mockVersionRepo = vi.mocked(documentVersionRepository);

const ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const OTHER_MEMBER_ID = "00000000-0000-4000-8000-000000000002";
const OUTSIDER_ID = "00000000-0000-4000-8000-000000000003";
const MY_WS = "11111111-1111-4111-8111-111111111111";
const OTHER_WS = "11111111-1111-4111-8111-222222222222";
const DOC_IN_MY_WS = "22222222-2222-4222-8222-111111111111";
const DOC_IN_OTHER_WS = "22222222-2222-4222-8222-222222222222";
const MISSING_DOC = "22222222-2222-4222-8222-999999999999";
const COMMENT_IN_MY_WS = "33333333-3333-4333-8333-111111111111";
const COMMENT_IN_OTHER_WS = "33333333-3333-4333-8333-222222222222";
const MISSING_COMMENT = "33333333-3333-4333-8333-999999999999";
const NOW = new Date("2026-10-01T09:00:00.000Z");

type WsRole = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";

const DOCUMENTS = new Map([
  [DOC_IN_MY_WS, { id: DOC_IN_MY_WS, workspaceId: MY_WS }],
  [DOC_IN_OTHER_WS, { id: DOC_IN_OTHER_WS, workspaceId: OTHER_WS }],
]);
const COMMENTS = new Map([
  [COMMENT_IN_MY_WS, { id: COMMENT_IN_MY_WS, authorId: OTHER_MEMBER_ID, targetId: DOC_IN_MY_WS }],
  [COMMENT_IN_OTHER_WS, { id: COMMENT_IN_OTHER_WS, authorId: OUTSIDER_ID, targetId: DOC_IN_OTHER_WS }],
]);

let actorRole: WsRole;

function roleOf(workspaceId: string, userId: string): WsRole | null {
  const roles: Record<string, Record<string, WsRole>> = {
    [MY_WS]: { [ACTOR_ID]: actorRole, [OTHER_MEMBER_ID]: "EDITOR" },
    [OTHER_WS]: { [OUTSIDER_ID]: "OWNER" },
  };
  return roles[workspaceId]?.[userId] ?? null;
}

function documentRecord(doc: { id: string; workspaceId: string }) {
  return { ...doc, folderId: null, name: "Doc", createdById: OTHER_MEMBER_ID, createdAt: NOW, updatedAt: NOW } as any;
}

function arrangeModel() {
  mockDocRepo.findByIdForMember.mockImplementation(async (documentId: string, userId: string) => {
    const doc = DOCUMENTS.get(documentId);
    return doc && roleOf(doc.workspaceId, userId) ? documentRecord(doc) : null;
  });
  // createComment's locking lookup (DATA-08) applies the same membership-scoped visibility
  mockDocRepo.lockByIdForMemberForKeyShare.mockImplementation(
    async (documentId: string, userId: string) => {
      const doc = DOCUMENTS.get(documentId);
      return doc && roleOf(doc.workspaceId, userId) ? { ...doc } : null;
    },
  );
  mockDocRepo.findById.mockImplementation(async (workspaceId: string, documentId: string) => {
    const doc = DOCUMENTS.get(documentId);
    return doc && doc.workspaceId === workspaceId ? documentRecord(doc) : null;
  });
  mockMemberRepo.findMembership.mockImplementation(async (workspaceId: string, userId: string) => {
    const role = roleOf(workspaceId, userId);
    return role
      ? ({
          id: `mem-${userId}`,
          workspaceId,
          userId,
          role,
          createdAt: NOW,
          updatedAt: NOW,
          user: { id: userId, email: `${userId}@example.com`, name: userId },
        } as any)
      : null;
  });
  mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
  mockCommentRepo.findById.mockImplementation(async (id: string) => {
    const c = COMMENTS.get(id);
    return c
      ? ({ ...c, content: "text", targetType: "DOCUMENT", createdAt: NOW, updatedAt: NOW } as any)
      : null;
  });
  // API-09: GET content is read-only (findByDocumentId); documents carry their content row
  mockContentRepo.findByDocumentId.mockResolvedValue({
    id: "content-1",
    documentId: DOC_IN_MY_WS,
    content: {},
    revision: 1,
    createdAt: NOW,
    updatedAt: NOW,
  } as any);
}

let server: http.Server;
let baseUrl: string;

function request(method: string, path: string, body?: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${signAccessToken({ userId: ACTOR_ID, tv: 0 })}`,
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

/** Every document-centric endpoint (no workspace in the URL), for a given document ID. */
const DOCUMENT_ENDPOINTS: Record<string, (docId: string) => [string, string, unknown?]> = {
  "GET content": (id) => ["GET", `/api/documents/${id}/content`],
  "PUT content": (id) => ["PUT", `/api/documents/${id}/content`, { content: {}, revision: 1 }],
  "POST versions": (id) => ["POST", `/api/documents/${id}/versions`, { expectedRevision: 1 }],
  "GET versions": (id) => ["GET", `/api/documents/${id}/versions`],
  "GET version": (id) => ["GET", `/api/documents/${id}/versions/1`],
  "POST restore": (id) => ["POST", `/api/documents/${id}/versions/1/restore`, { expectedRevision: 1 }],
  "POST comment": (id) => ["POST", "/api/comments", { content: "hi", targetType: "DOCUMENT", targetId: id }],
  "GET comments": (id) => ["GET", `/api/comments?targetType=DOCUMENT&targetId=${id}`],
};

const COMMENT_ENDPOINTS: Record<string, (commentId: string) => [string, string, unknown?]> = {
  "PATCH comment": (id) => ["PATCH", `/api/comments/${id}`, { content: "edited" }],
  "DELETE comment": (id) => ["DELETE", `/api/comments/${id}`],
};

async function call(endpoint: (id: string) => [string, string, unknown?], id: string) {
  const [method, path, body] = endpoint(id);
  const res = await request(method, path, body);
  return { status: res.status, body: await res.json() };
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
  actorRole = "EDITOR";
  mockFindUser.mockResolvedValue({
    id: ACTOR_ID,
    email: "actor@example.com",
    name: "Actor",
    isEmailVerified: true,
    createdAt: NOW,
    tokenVersion: 0,
  });
  arrangeModel();
});

describe("Document existence is not disclosed to non-members (SEC-08)", () => {
  it.each(Object.keys(DOCUMENT_ENDPOINTS))(
    "%s: an existing document in another workspace and a nonexistent document return identical 404 bodies",
    async (label) => {
      const endpoint = DOCUMENT_ENDPOINTS[label]!;

      const foreign = await call(endpoint, DOC_IN_OTHER_WS);
      const missing = await call(endpoint, MISSING_DOC);

      expect(foreign).toEqual({
        status: 404,
        body: { success: false, error: { message: "Document not found", statusCode: 404 } },
      });
      expect(foreign).toEqual(missing);
      // The lookup is scoped to the authenticated caller (comment creation uses the locking
      // variant inside its transaction, DATA-08)
      if (label === "POST comment") {
        expect(mockDocRepo.lockByIdForMemberForKeyShare).toHaveBeenCalledWith(
          DOC_IN_OTHER_WS,
          ACTOR_ID,
          expect.anything(),
        );
      } else {
        expect(mockDocRepo.findByIdForMember).toHaveBeenCalledWith(DOC_IN_OTHER_WS, ACTOR_ID);
      }
    },
  );

  it.each(Object.keys(COMMENT_ENDPOINTS))(
    "%s: a comment on another workspace's document and a nonexistent comment return identical 404 bodies",
    async (label) => {
      const endpoint = COMMENT_ENDPOINTS[label]!;

      const foreign = await call(endpoint, COMMENT_IN_OTHER_WS);
      const missing = await call(endpoint, MISSING_COMMENT);

      expect(foreign).toEqual({
        status: 404,
        body: { success: false, error: { message: "Comment not found", statusCode: 404 } },
      });
      expect(foreign).toEqual(missing);
      expect(mockCommentRepo.update).not.toHaveBeenCalled();
      expect(mockCommentRepo.delete).not.toHaveBeenCalled();
    },
  );
});

describe("Members keep their existing behavior (SEC-08)", () => {
  it("a member still reads content of a document in their workspace", async () => {
    const res = await call(DOCUMENT_ENDPOINTS["GET content"]!, DOC_IN_MY_WS);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.documentId).toBe(DOC_IN_MY_WS);
  });

  it("a workspace VIEWER still gets 403 (not 404) when editing content", async () => {
    actorRole = "VIEWER";

    const res = await call(DOCUMENT_ENDPOINTS["PUT content"]!, DOC_IN_MY_WS);

    expect(res).toEqual({
      status: 403,
      body: {
        success: false,
        error: { message: "You do not have permission to edit this document", statusCode: 403 },
      },
    });
    expect(mockContentRepo.updateWithRevision).not.toHaveBeenCalled();
  });

  it.each([
    ["PATCH comment", "You do not have permission to edit this comment"],
    ["DELETE comment", "You do not have permission to delete this comment"],
  ])("%s: a member who is not the author still gets 403", async (label, message) => {
    const res = await call(COMMENT_ENDPOINTS[label]!, COMMENT_IN_MY_WS);

    expect(res).toEqual({ status: 403, body: { success: false, error: { message, statusCode: 403 } } });
    expect(mockCommentRepo.update).not.toHaveBeenCalled();
    expect(mockCommentRepo.delete).not.toHaveBeenCalled();
  });
});

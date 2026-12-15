import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import type http from "node:http";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { signAccessToken } from "../../lib/jwt.js";
import { folderRepository } from "./folder.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { documentRepository } from "../documents/document.repository.js";
import { documentAccessRepository } from "../document-access/document-access.repository.js";
import { commentRepository } from "../comments/comment.repository.js";

// DATA-04 at the HTTP boundary: real route, authenticate, controller, FolderService,
// DocumentAccessService calculation and error middleware. Only persistence is mocked.
const fakeTx = { _isTx: true };

vi.mock("../../lib/prisma.js", () => {
  const client = {
    user: { findUnique: vi.fn() },
    $transaction: vi.fn(async (callback: (tx: unknown) => unknown) => callback(fakeTx)),
  };
  return { prisma: client, default: client };
});

vi.mock("./folder.repository.js", () => ({
  FolderRepository: vi.fn(),
  folderRepository: {
    findSubtreeFolderIds: vi.fn(),
    lockFoldersForUpdate: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("../memberships/membership.repository.js", () => ({
  MembershipRepository: vi.fn(),
  membershipRepository: {
    findMembership: vi.fn(),
    lockMembershipForUpdate: vi.fn(),
  },
}));

vi.mock("../documents/document.repository.js", () => ({
  DocumentRepository: vi.fn(),
  documentRepository: { lockIdsByFolderIdsForUpdate: vi.fn() },
}));

vi.mock("../document-access/document-access.repository.js", () => ({
  DocumentAccessRepository: vi.fn(),
  documentAccessRepository: { findByUserAndDocumentIds: vi.fn() },
}));

vi.mock("../comments/comment.repository.js", () => ({
  CommentRepository: vi.fn(),
  commentRepository: { deleteByTargets: vi.fn() },
}));

const mockFindUser = vi.mocked(prisma.user.findUnique) as unknown as ReturnType<typeof vi.fn>;
const mockFolderRepo = vi.mocked(folderRepository);
const mockMemberRepo = vi.mocked(membershipRepository);
const mockDocRepo = vi.mocked(documentRepository);
const mockDocAccessRepo = vi.mocked(documentAccessRepository);
const mockCommentRepo = vi.mocked(commentRepository);

const ACTOR_ID = "00000000-0000-4000-8000-000000000001";
const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
const FOLDER_ID = "33333333-3333-4333-8333-333333333333";
const CHILD_FOLDER_ID = "33333333-3333-4333-8333-444444444444";
const DOC_A = "22222222-2222-4222-8222-aaaaaaaaaaaa";
const DOC_B = "22222222-2222-4222-8222-bbbbbbbbbbbb";
const NOW = new Date("2026-10-01T09:00:00.000Z");

type WsRole = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";

/** A root folder with one child folder and two documents; DOC_B carries the given override. */
function arrange(actorRole: WsRole, docBOverride: "VIEWER" | "COMMENTER" | null) {
  mockMemberRepo.findMembership.mockResolvedValue({
    id: "mem-actor",
    workspaceId: WORKSPACE_ID,
    userId: ACTOR_ID,
    role: actorRole,
    createdAt: NOW,
    updatedAt: NOW,
    user: { id: ACTOR_ID, email: "actor@example.com", name: "Actor" },
  } as any);
  mockMemberRepo.lockMembershipForUpdate.mockResolvedValue({ id: "mem-actor" });
  mockFolderRepo.findSubtreeFolderIds.mockResolvedValue([FOLDER_ID, CHILD_FOLDER_ID]);
  mockFolderRepo.lockFoldersForUpdate.mockResolvedValue([FOLDER_ID, CHILD_FOLDER_ID]);
  mockFolderRepo.delete.mockResolvedValue(true);
  mockDocRepo.lockIdsByFolderIdsForUpdate.mockResolvedValue([DOC_A, DOC_B]);
  mockDocAccessRepo.findByUserAndDocumentIds.mockResolvedValue(
    docBOverride ? ([{ documentId: DOC_B, role: docBOverride }] as any) : [],
  );
  mockCommentRepo.deleteByTargets.mockResolvedValue(0);
}

let server: http.Server;
let baseUrl: string;

function deleteFolder() {
  return fetch(`${baseUrl}/api/workspaces/${WORKSPACE_ID}/folders/${FOLDER_ID}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${signAccessToken({ userId: ACTOR_ID, tv: 0 })}` },
  });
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

describe("Folder deletion authorization over HTTP (DATA-04)", () => {
  it.each(["VIEWER", "COMMENTER"] as const)(
    "workspace EDITOR gets 403 when a descendant document is restricted to %s; nothing is deleted",
    async (override) => {
      arrange("EDITOR", override);

      const res = await deleteFolder();

      expect(res.status).toBe(403);
      expect(await res.json()).toEqual({
        success: false,
        error: {
          message: "You do not have permission to delete one or more documents in this folder",
          statusCode: 403,
        },
      });
      expect(mockCommentRepo.deleteByTargets).not.toHaveBeenCalled();
      expect(mockFolderRepo.delete).not.toHaveBeenCalled();
    },
  );

  it("workspace EDITOR with only inherited access gets the existing success response", async () => {
    arrange("EDITOR", null);

    const res = await deleteFolder();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      data: { message: "Folder deleted successfully" },
    });
    expect(mockCommentRepo.deleteByTargets).toHaveBeenCalledWith("DOCUMENT", [DOC_A, DOC_B], fakeTx);
    expect(mockFolderRepo.delete).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, fakeTx);
  });

  it.each(["OWNER", "ADMIN"] as const)(
    "%s can delete a folder containing a restricted document",
    async (role) => {
      arrange(role, "VIEWER");

      const res = await deleteFolder();

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        success: true,
        data: { message: "Folder deleted successfully" },
      });
      expect(mockFolderRepo.delete).toHaveBeenCalledOnce();
    },
  );
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { DocumentService, DOCUMENT_NAME_TAKEN_MESSAGE } from "./document.service.js";
import { documentRepository } from "./document.repository.js";
import { folderRepository } from "../folders/folder.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { commentRepository } from "../comments/comment.repository.js";
import { documentAccessRepository } from "../document-access/document-access.repository.js";
import { workspaceRepository } from "../workspace/workspace.repository.js";
import { prisma } from "../../lib/prisma.js";
import { CommentTargetType, Prisma } from "../../generated/prisma/client.js";
import { NotFoundError, ForbiddenError, ConflictError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// Mock all repository modules
// ---------------------------------------------------------------------------
vi.mock("./document.repository.js", () => ({
  documentRepository: {
    create: vi.fn(),
    findById: vi.fn(),
    // Resolves undefined after resetAllMocks: "no other document has this name here"
    findByNameInLocation: vi.fn(),
    findByWorkspace: vi.fn(),
    update: vi.fn(),
    moveDocument: vi.fn(),
    delete: vi.fn(),
    findSharedWithMe: vi.fn(),
    countSharedWithMe: vi.fn(),
  },
}));

vi.mock("../folders/folder.repository.js", () => ({
  folderRepository: {
    findById: vi.fn(),
  },
}));

vi.mock("../memberships/membership.repository.js", () => ({
  membershipRepository: {
    findMembership: vi.fn(),
  },
}));

vi.mock("../comments/comment.repository.js", () => ({
  commentRepository: {
    deleteByTarget: vi.fn(),
  },
}));

// Rename/move/delete authorize through the real DocumentAccessService resolver,
// which reads memberships, the document and any document-level override.
vi.mock("../document-access/document-access.repository.js", () => ({
  documentAccessRepository: {
    findByDocumentAndUser: vi.fn(),
  },
}));

// createDocument locks the workspace row FOR SHARE inside its transaction (DATA-08)
vi.mock("../workspace/workspace.repository.js", () => ({
  workspaceRepository: {
    lockWorkspaceForShare: vi.fn(),
  },
}));

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    $transaction: vi.fn(),
  },
}));

// ---------------------------------------------------------------------------
// Typed mock helpers
// ---------------------------------------------------------------------------
const mockDocRepo = vi.mocked(documentRepository);
const mockFolderRepo = vi.mocked(folderRepository);
const mockMemberRepo = vi.mocked(membershipRepository);
const mockCommentRepo = vi.mocked(commentRepository);
const mockDocAccessRepo = vi.mocked(documentAccessRepository);
const mockWorkspaceRepo = vi.mocked(workspaceRepository);
const mockPrisma = vi.mocked(prisma);
const mockTransactionClient = {} as Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// Shared test fixtures
// ---------------------------------------------------------------------------
const WORKSPACE_ID = "ws-001";
const ACTOR_USER_ID = "user-actor";
const DOCUMENT_ID = "doc-001";
const FOLDER_ID = "folder-001";

const NOW = new Date("2025-01-01T00:00:00Z");

/** Factory: create a membership record with joined user profile. */
function makeMembership(
  userId: string,
  role: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER",
) {
  return {
    id: `membership-${userId}`,
    workspaceId: WORKSPACE_ID,
    userId,
    role,
    createdAt: NOW,
    updatedAt: NOW,
    user: {
      id: userId,
      email: `${userId}@test.com`,
      name: userId,
    },
  };
}

/** Factory: create a document record. */
function makeDocument(overrides?: {
  id?: string;
  name?: string;
  folderId?: string | null;
}) {
  return {
    id: overrides?.id ?? DOCUMENT_ID,
    workspaceId: WORKSPACE_ID,
    name: overrides?.name ?? "Test Doc",
    type: "DOCUMENT" as const,
    folderId: overrides?.folderId ?? null,
    createdById: ACTOR_USER_ID,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

/** Factory: create a folder record. */
function makeFolder(folderId: string = FOLDER_ID) {
  return {
    id: folderId,
    workspaceId: WORKSPACE_ID,
    name: "Test Folder",
    parentFolderId: null,
    createdById: ACTOR_USER_ID,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

// ---------------------------------------------------------------------------
// Service instance under test
// ---------------------------------------------------------------------------
const service = new DocumentService();

beforeEach(() => {
  vi.resetAllMocks();

  // Run the service's transaction callback with one stable mock transaction client.
  mockPrisma.$transaction.mockImplementation(
    (async (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      callback(mockTransactionClient)) as unknown as typeof prisma.$transaction,
  );
  mockCommentRepo.deleteByTarget.mockResolvedValue(0);
  // createDocument's workspace lock: the workspace still exists
  mockWorkspaceRepo.lockWorkspaceForShare.mockResolvedValue(true);
  // Defaults for the access resolver: the document exists, no document-level override.
  mockDocRepo.findById.mockResolvedValue(makeDocument());
  mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
});

// ===========================================================================
// 1. Non-member → 404 "Workspace not found"
// ===========================================================================
describe("Non-member authorization", () => {
  it("createDocument rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" }),
    ).rejects.toThrow(NotFoundError);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" }),
    ).rejects.toThrow("Workspace not found");
  });

  it("listDocuments rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.listDocuments(WORKSPACE_ID, ACTOR_USER_ID),
    ).rejects.toThrow(NotFoundError);
  });

  it("getDocument rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.getDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow(NotFoundError);
  });

  it("renameDocument rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.renameDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { name: "New" }),
    ).rejects.toThrow(NotFoundError);
  });

  it("moveDocument rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: null }),
    ).rejects.toThrow(NotFoundError);
  });

  it("deleteDocument rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.deleteDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow(NotFoundError);
  });
});

// ===========================================================================
// 2. VIEWER cannot mutate documents
// ===========================================================================
describe("VIEWER is forbidden from mutation operations", () => {
  it("createDocument throws ForbiddenError for VIEWER", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" }),
    ).rejects.toThrow(ForbiddenError);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" }),
    ).rejects.toThrow("You do not have permission to modify documents in this workspace");
  });

  it("renameDocument throws ForbiddenError for VIEWER", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));

    await expect(
      service.renameDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { name: "New" }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("moveDocument throws ForbiddenError for VIEWER", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));

    await expect(
      service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: null }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("deleteDocument throws ForbiddenError for VIEWER", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));

    await expect(
      service.deleteDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow(ForbiddenError);
  });
});

// ===========================================================================
// 3. OWNER, ADMIN, EDITOR can mutate documents
// ===========================================================================
describe("OWNER, ADMIN, EDITOR can mutate documents", () => {
  it.each(["OWNER", "ADMIN", "EDITOR"] as const)(
    "%s can create a document",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      const doc = makeDocument();
      mockDocRepo.create.mockResolvedValue(doc);

      const result = await service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Test Doc" });
      expect(result.id).toBe(DOCUMENT_ID);
      expect(result.name).toBe("Test Doc");
    },
  );

  it.each(["OWNER", "ADMIN", "EDITOR"] as const)(
    "%s can rename a document",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      const updated = makeDocument({ name: "Renamed" });
      mockDocRepo.update.mockResolvedValue(updated);

      const result = await service.renameDocument(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { name: "Renamed" },
      );
      expect(result.name).toBe("Renamed");
    },
  );

  it.each(["OWNER", "ADMIN", "EDITOR"] as const)(
    "%s can delete a document",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockDocRepo.delete.mockResolvedValue(true);

      const result = await service.deleteDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);
      expect(result.message).toBe("Document deleted successfully");
    },
  );
});

// ===========================================================================
// 4. Any member role can read documents
// ===========================================================================
describe("Any member role can read documents", () => {
  it.each(["OWNER", "ADMIN", "EDITOR", "VIEWER"] as const)(
    "%s can call listDocuments",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockDocRepo.findByWorkspace.mockResolvedValue([makeDocument()]);

      const result = await service.listDocuments(WORKSPACE_ID, ACTOR_USER_ID);
      expect(result).toHaveLength(1);
    },
  );

  it.each(["OWNER", "ADMIN", "EDITOR", "VIEWER"] as const)(
    "%s can call getDocument",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockDocRepo.findById.mockResolvedValue(makeDocument());

      const result = await service.getDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);
      expect(result.id).toBe(DOCUMENT_ID);
    },
  );
});

// ===========================================================================
// 5. createDocument — folder validation
// ===========================================================================
describe("createDocument — folder validation", () => {
  it("creates a root-level document when no folderId is provided", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    const doc = makeDocument();
    mockDocRepo.create.mockResolvedValue(doc);

    const result = await service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Root Doc" });

    expect(mockDocRepo.create).toHaveBeenCalledWith(
      {
        workspaceId: WORKSPACE_ID,
        name: "Root Doc",
        folderId: null,
        createdById: ACTOR_USER_ID,
      },
      mockTransactionClient,
    );
    expect(result.folderId).toBeNull();
  });

  it("creates a document of the requested type", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.create.mockResolvedValue({ ...makeDocument(), type: "ROADMAP" });

    const result = await service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, {
      name: "Launch",
      type: "ROADMAP",
    });

    expect(mockDocRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Launch", type: "ROADMAP" }),
      mockTransactionClient,
    );
    expect(result.type).toBe("ROADMAP");
  });

  it("creates a document inside a valid folder", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findById.mockResolvedValue(makeFolder());
    const doc = makeDocument({ folderId: FOLDER_ID });
    mockDocRepo.create.mockResolvedValue(doc);

    const result = await service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, {
      name: "Nested Doc",
      folderId: FOLDER_ID,
    });

    expect(mockFolderRepo.findById).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID);
    expect(result.folderId).toBe(FOLDER_ID);
  });

  it("throws 404 when folderId points to a nonexistent folder", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, {
        name: "Doc",
        folderId: "nonexistent-folder",
      }),
    ).rejects.toThrow(NotFoundError);

    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, {
        name: "Doc",
        folderId: "nonexistent-folder",
      }),
    ).rejects.toThrow("Folder not found");
  });

  it("does not validate folder when folderId is not provided", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.create.mockResolvedValue(makeDocument());

    await service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" });

    expect(mockFolderRepo.findById).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// 5b. DATA-08 — createDocument locks the workspace row before inserting
// ===========================================================================
describe("createDocument — workspace FOR SHARE lock (DATA-08)", () => {
  it("runs in one 10s transaction: pre-checks first, then the workspace lock, then the insert", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findById.mockResolvedValue(makeFolder());
    mockDocRepo.create.mockResolvedValue(makeDocument({ folderId: FOLDER_ID }));

    await service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc", folderId: FOLDER_ID });

    expect(mockPrisma.$transaction).toHaveBeenCalledOnce();
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10000,
      timeout: 10000,
    });
    expect(mockWorkspaceRepo.lockWorkspaceForShare).toHaveBeenCalledWith(
      WORKSPACE_ID,
      mockTransactionClient,
    );
    expect(mockDocRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: WORKSPACE_ID, folderId: FOLDER_ID }),
      mockTransactionClient,
    );

    const order = [
      mockMemberRepo.findMembership.mock.invocationCallOrder[0]!,
      mockFolderRepo.findById.mock.invocationCallOrder[0]!,
      mockWorkspaceRepo.lockWorkspaceForShare.mock.invocationCallOrder[0]!,
      mockDocRepo.create.mock.invocationCallOrder[0]!,
    ];
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("returns 404 Workspace not found and inserts nothing when the workspace is gone at lock time", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockWorkspaceRepo.lockWorkspaceForShare.mockResolvedValue(false);

    const promise = service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" });
    await expect(promise).rejects.toBeInstanceOf(NotFoundError);
    await expect(promise).rejects.toThrow("Workspace not found");
    expect(mockDocRepo.create).not.toHaveBeenCalled();
  });

  it("with a folder, a missing workspace is still reported as 404 Workspace not found (no folder re-check)", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findById.mockResolvedValue(makeFolder());
    mockWorkspaceRepo.lockWorkspaceForShare.mockResolvedValue(false);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc", folderId: FOLDER_ID }),
    ).rejects.toThrow("Workspace not found");
    expect(mockFolderRepo.findById).toHaveBeenCalledOnce(); // only the pre-check
    expect(mockDocRepo.create).not.toHaveBeenCalled();
  });

  it("membership, role and folder pre-checks fail before any transaction is opened", async () => {
    mockMemberRepo.findMembership.mockResolvedValueOnce(null);
    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" }),
    ).rejects.toThrow("Workspace not found");

    mockMemberRepo.findMembership.mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "VIEWER"));
    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" }),
    ).rejects.toThrow(ForbiddenError);

    mockMemberRepo.findMembership.mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findById.mockResolvedValueOnce(null);
    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc", folderId: FOLDER_ID }),
    ).rejects.toThrow("Folder not found");

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockWorkspaceRepo.lockWorkspaceForShare).not.toHaveBeenCalled();
    expect(mockDocRepo.create).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// 6. listDocuments — folder filtering
// ===========================================================================
describe("listDocuments — folder filtering", () => {
  it("lists all documents when folderId is not specified", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findByWorkspace.mockResolvedValue([
      makeDocument({ id: "doc-1" }),
      makeDocument({ id: "doc-2" }),
    ]);

    const result = await service.listDocuments(WORKSPACE_ID, ACTOR_USER_ID);

    expect(result).toHaveLength(2);
    expect(mockDocRepo.findByWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, undefined);
  });

  it("lists documents filtered by a valid folderId", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockFolderRepo.findById.mockResolvedValue(makeFolder());
    mockDocRepo.findByWorkspace.mockResolvedValue([
      makeDocument({ id: "doc-in-folder", folderId: FOLDER_ID }),
    ]);

    const result = await service.listDocuments(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);

    expect(mockFolderRepo.findById).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID);
    expect(mockDocRepo.findByWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID);
    expect(result).toHaveLength(1);
  });

  it("lists root-level documents when folderId is null", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.findByWorkspace.mockResolvedValue([]);

    const result = await service.listDocuments(WORKSPACE_ID, ACTOR_USER_ID, null);

    // null is falsy — folder validation is skipped; passes directly to repository
    expect(mockFolderRepo.findById).not.toHaveBeenCalled();
    expect(mockDocRepo.findByWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, null);
    expect(result).toHaveLength(0);
  });

  it("throws 404 when filtering by a nonexistent folderId", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.listDocuments(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent-folder"),
    ).rejects.toThrow("Folder not found");
  });
});

// ===========================================================================
// 7. getDocument — document not found
// ===========================================================================
describe("getDocument — document not found", () => {
  it("throws 404 when document does not exist in the workspace", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(null);

    await expect(
      service.getDocument(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent-doc"),
    ).rejects.toThrow(NotFoundError);

    mockDocRepo.findById.mockResolvedValue(null);

    await expect(
      service.getDocument(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent-doc"),
    ).rejects.toThrow("Document not found");
  });
});

// A document ID from another workspace must not be returned in the requested workspace.
describe("Cross-workspace document isolation", () => {
  it("returns not found when the document is not present in the requested workspace", async () => {
    const requestedWorkspaceId = "ws-requested";
    const documentFromOtherWorkspaceId = "doc-from-other-workspace";
    mockMemberRepo.findMembership.mockResolvedValue({
      ...makeMembership(ACTOR_USER_ID, "EDITOR"),
      workspaceId: requestedWorkspaceId,
    });
    mockDocRepo.findById.mockResolvedValue(null);

    await expect(
      service.getDocument(requestedWorkspaceId, ACTOR_USER_ID, documentFromOtherWorkspaceId),
    ).rejects.toThrow("Document not found");

    expect(mockDocRepo.findById).toHaveBeenCalledWith(
      requestedWorkspaceId,
      documentFromOtherWorkspaceId,
    );
  });
});

// ===========================================================================
// 8. renameDocument — document not found
// ===========================================================================
describe("renameDocument — document not found", () => {
  it("throws 404 when updating a nonexistent document", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.update.mockResolvedValue(null);

    await expect(
      service.renameDocument(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent-doc", { name: "New" }),
    ).rejects.toThrow(NotFoundError);

    mockDocRepo.update.mockResolvedValue(null);

    await expect(
      service.renameDocument(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent-doc", { name: "New" }),
    ).rejects.toThrow("Document not found");
  });
});

// ===========================================================================
// 9. moveDocument — full behavior
// ===========================================================================
describe("moveDocument", () => {
  it("moves a document to a valid target folder", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findById.mockResolvedValue(makeFolder("folder-target"));
    const moved = makeDocument({ folderId: "folder-target" });
    mockDocRepo.moveDocument.mockResolvedValue(moved);

    const result = await service.moveDocument(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: "folder-target" },
    );

    expect(mockFolderRepo.findById).toHaveBeenCalledWith(WORKSPACE_ID, "folder-target");
    expect(mockDocRepo.moveDocument).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID, "folder-target");
    expect(result.folderId).toBe("folder-target");
  });

  it("moves a document to workspace root (folderId = null)", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
    const moved = makeDocument({ folderId: null });
    mockDocRepo.moveDocument.mockResolvedValue(moved);

    const result = await service.moveDocument(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: null },
    );

    // Null means root — no folder validation needed
    expect(mockFolderRepo.findById).not.toHaveBeenCalled();
    expect(result.folderId).toBeNull();
  });

  it("throws 404 when target folder does not exist", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: "bad-folder" }),
    ).rejects.toThrow("Folder not found");
  });

  it("throws 404 when document does not exist during move", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.moveDocument.mockResolvedValue(null);

    await expect(
      service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: null }),
    ).rejects.toThrow("Document not found");
  });
});

// ===========================================================================
// 9b. DATA-04: destination folder deleted concurrently (P2003) mapping
// ===========================================================================
describe("createDocument / moveDocument — P2003 mapping when the folder is deleted concurrently", () => {
  const fkError = () =>
    new Prisma.PrismaClientKnownRequestError("Foreign key constraint violated", {
      code: "P2003",
      clientVersion: "7.10.0",
    });

  beforeEach(() => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
  });

  it("createDocument maps P2003 to 404 Folder not found when the folder is confirmed missing", async () => {
    mockFolderRepo.findById
      .mockResolvedValueOnce(makeFolder()) // pre-check passes
      .mockResolvedValueOnce(null); // re-check after the FK failure
    mockDocRepo.create.mockRejectedValue(fkError());

    const promise = service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc", folderId: FOLDER_ID });
    await expect(promise).rejects.toThrow(NotFoundError);
    await expect(promise).rejects.toThrow("Folder not found");
    expect(mockFolderRepo.findById).toHaveBeenNthCalledWith(2, WORKSPACE_ID, FOLDER_ID);
  });

  it("createDocument rethrows the original P2003 when the folder still exists", async () => {
    mockFolderRepo.findById.mockResolvedValue(makeFolder());
    const original = fkError();
    mockDocRepo.create.mockRejectedValue(original);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc", folderId: FOLDER_ID }),
    ).rejects.toBe(original);
  });

  it("createDocument rethrows P2003 at workspace root without a folder re-check", async () => {
    const original = fkError();
    mockDocRepo.create.mockRejectedValue(original);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" }),
    ).rejects.toBe(original);
    expect(mockFolderRepo.findById).not.toHaveBeenCalled();
  });

  it("createDocument rethrows unrelated errors without a folder re-check", async () => {
    mockFolderRepo.findById.mockResolvedValue(makeFolder());
    const original = new Error("connection reset");
    mockDocRepo.create.mockRejectedValue(original);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc", folderId: FOLDER_ID }),
    ).rejects.toBe(original);
    expect(mockFolderRepo.findById).toHaveBeenCalledOnce();
  });

  it("moveDocument maps P2003 to 404 Folder not found when the destination is confirmed missing", async () => {
    mockFolderRepo.findById
      .mockResolvedValueOnce(makeFolder("folder-target"))
      .mockResolvedValueOnce(null);
    mockDocRepo.moveDocument.mockRejectedValue(fkError());

    const promise = service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: "folder-target" });
    await expect(promise).rejects.toThrow(NotFoundError);
    await expect(promise).rejects.toThrow("Folder not found");
  });

  it("moveDocument rethrows the original P2003 when the destination still exists", async () => {
    mockFolderRepo.findById.mockResolvedValue(makeFolder("folder-target"));
    const original = fkError();
    mockDocRepo.moveDocument.mockRejectedValue(original);

    await expect(
      service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: "folder-target" }),
    ).rejects.toBe(original);
  });

  it("moveDocument to root rethrows P2003 without a folder re-check", async () => {
    const original = fkError();
    mockDocRepo.moveDocument.mockRejectedValue(original);

    await expect(
      service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: null }),
    ).rejects.toBe(original);
    expect(mockFolderRepo.findById).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// 10. deleteDocument — full behavior
// ===========================================================================
describe("deleteDocument", () => {
  it("deletes the document and its comments in the same transaction", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.delete.mockResolvedValue(true);
    mockCommentRepo.deleteByTarget.mockResolvedValue(2);

    const result = await service.deleteDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    expect(result).toEqual({ message: "Document deleted successfully" });
    expect(mockPrisma.$transaction).toHaveBeenCalledOnce();
    expect(mockDocRepo.delete).toHaveBeenCalledWith(
      WORKSPACE_ID,
      DOCUMENT_ID,
      mockTransactionClient,
    );
    expect(mockCommentRepo.deleteByTarget).toHaveBeenCalledWith(
      CommentTargetType.DOCUMENT,
      DOCUMENT_ID,
      mockTransactionClient,
    );
  });

  it("throws 404 and skips comment cleanup when the document does not exist", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
    mockDocRepo.delete.mockResolvedValue(false);

    await expect(
      service.deleteDocument(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent-doc"),
    ).rejects.toThrow("Document not found");

    expect(mockCommentRepo.deleteByTarget).not.toHaveBeenCalled();
  });

  it("propagates comment cleanup errors so the transaction can roll back", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.delete.mockResolvedValue(true);
    mockCommentRepo.deleteByTarget.mockRejectedValue(new Error("Comment cleanup failed"));

    await expect(
      service.deleteDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow("Comment cleanup failed");

    expect(mockDocRepo.delete).toHaveBeenCalledWith(
      WORKSPACE_ID,
      DOCUMENT_ID,
      mockTransactionClient,
    );
    expect(mockCommentRepo.deleteByTarget).toHaveBeenCalledWith(
      CommentTargetType.DOCUMENT,
      DOCUMENT_ID,
      mockTransactionClient,
    );
  });

  it("returns not found on a subsequent read after the repository reports deletion", async () => {
    let documentExists = true;
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.delete.mockImplementation(async () => {
      documentExists = false;
      return true;
    });
    mockDocRepo.findById.mockImplementation(async () =>
      documentExists ? makeDocument() : null,
    );

    await service.deleteDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    await expect(
      service.getDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow("Document not found");
  });
});

// ===========================================================================
// 11. Tenant isolation — repository calls include workspaceId
// ===========================================================================
describe("Tenant isolation — workspaceId passed to every repository call", () => {
  it("createDocument passes workspaceId to documentRepository.create", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.create.mockResolvedValue(makeDocument());

    await service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" });

    expect(mockDocRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: WORKSPACE_ID }),
      mockTransactionClient,
    );
  });

  it("getDocument passes workspaceId to documentRepository.findById", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());

    await service.getDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    expect(mockDocRepo.findById).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID);
  });

  it("renameDocument passes workspaceId to documentRepository.update", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.update.mockResolvedValue(makeDocument({ name: "Renamed" }));

    await service.renameDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { name: "Renamed" });

    expect(mockDocRepo.update).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID, { name: "Renamed" });
  });

  it("moveDocument passes workspaceId to documentRepository.moveDocument", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.moveDocument.mockResolvedValue(makeDocument({ folderId: null }));

    await service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: null });

    expect(mockDocRepo.moveDocument).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID, null);
  });

  it("deleteDocument passes workspaceId to documentRepository.delete", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
    mockDocRepo.delete.mockResolvedValue(true);

    await service.deleteDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    expect(mockDocRepo.delete).toHaveBeenCalledWith(
      WORKSPACE_ID,
      DOCUMENT_ID,
      mockTransactionClient,
    );
  });
});

// ===========================================================================
// 12. DTO mapping correctness
// ===========================================================================
describe("DTO mapping", () => {
  it("createDocument returns a properly shaped DocumentDTO", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    const doc = makeDocument();
    mockDocRepo.create.mockResolvedValue(doc);

    const result = await service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Test Doc" });

    expect(result).toEqual({
      id: DOCUMENT_ID,
      workspaceId: WORKSPACE_ID,
      folderId: null,
      name: "Test Doc",
      type: "DOCUMENT",
      createdById: ACTOR_USER_ID,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

  it("getDocument returns a properly shaped DocumentDTO", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());

    const result = await service.getDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    expect(result).toHaveProperty("id", DOCUMENT_ID);
    expect(result).toHaveProperty("workspaceId", WORKSPACE_ID);
    expect(result).toHaveProperty("folderId", null);
    expect(result).toHaveProperty("name", "Test Doc");
    expect(result).toHaveProperty("createdById", ACTOR_USER_ID);
    expect(result).toHaveProperty("createdAt");
    expect(result).toHaveProperty("updatedAt");
    expect(result.createdAt).toBeInstanceOf(Date);
  });

  it("listDocuments returns an array of DocumentDTOs", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.findByWorkspace.mockResolvedValue([
      makeDocument({ id: "doc-a", name: "Doc A" }),
      makeDocument({ id: "doc-b", name: "Doc B" }),
    ]);

    const result = await service.listDocuments(WORKSPACE_ID, ACTOR_USER_ID);

    expect(result).toHaveLength(2);
    expect(result[0].id).toBe("doc-a");
    expect(result[0].name).toBe("Doc A");
    expect(result[1].id).toBe("doc-b");
    expect(result[1].name).toBe("Doc B");
  });

  it("listDocuments returns empty array when workspace has no documents", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findByWorkspace.mockResolvedValue([]);

    const result = await service.listDocuments(WORKSPACE_ID, ACTOR_USER_ID);

    expect(result).toEqual([]);
  });
});

// ===========================================================================
// 13. createdById is set to the actor
// ===========================================================================
describe("createdById tracking", () => {
  it("createDocument sets createdById to the actor's userId", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.create.mockResolvedValue(makeDocument());

    await service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" });

    expect(mockDocRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ createdById: ACTOR_USER_ID }),
      mockTransactionClient,
    );
  });
});

// ===========================================================================
// 14. Guard ordering — membership checked before any repository operation
// ===========================================================================
describe("Guard ordering", () => {
  it("membership is checked before document creation", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" }),
    ).rejects.toThrow(NotFoundError);

    // Document repo should never have been touched
    expect(mockDocRepo.create).not.toHaveBeenCalled();
  });

  it("role is checked before document mutation", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));

    await expect(
      service.deleteDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow(ForbiddenError);

    // Delete should never have been called
    expect(mockDocRepo.delete).not.toHaveBeenCalled();
  });

  it("folder existence is validated before document creation inside a folder", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, {
        name: "Doc",
        folderId: "bad-folder",
      }),
    ).rejects.toThrow("Folder not found");

    // Document should not have been created
    expect(mockDocRepo.create).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// 15. AUTHZ-01 — metadata operations honour effective document access
// ===========================================================================
describe("Metadata operations use effective document access (AUTHZ-01)", () => {
  type WsRole = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
  type DocRole = "VIEWER" | "COMMENTER" | "EDITOR";

  /** Arrange the actor's workspace role and optional document-level override. */
  function arrangeAccess(workspaceRole: WsRole, overrideRole: DocRole | null) {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, workspaceRole));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      overrideRole
        ? {
            id: `access-${ACTOR_USER_ID}`,
            documentId: DOCUMENT_ID,
            userId: ACTOR_USER_ID,
            role: overrideRole,
            sharedById: null,
            lastModifiedById: null,
            createdAt: NOW,
            updatedAt: NOW,
          }
        : null,
    );
  }

  const rename = () =>
    service.renameDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { name: "Renamed" });
  const moveToFolder = () =>
    service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: FOLDER_ID });
  const remove = () => service.deleteDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

  function expectNoMutation() {
    expect(mockDocRepo.update).not.toHaveBeenCalled();
    expect(mockDocRepo.moveDocument).not.toHaveBeenCalled();
    expect(mockDocRepo.delete).not.toHaveBeenCalled();
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockCommentRepo.deleteByTarget).not.toHaveBeenCalled();
  }

  describe.each(["VIEWER", "COMMENTER"] as const)(
    "workspace EDITOR restricted to document %s",
    (overrideRole) => {
      beforeEach(() => arrangeAccess("EDITOR", overrideRole));

      it("cannot rename", async () => {
        await expect(rename()).rejects.toThrow(ForbiddenError);
        await expect(rename()).rejects.toThrow("You do not have permission to rename this document");
        expectNoMutation();
      });

      it("cannot move (and the destination folder is not even looked up)", async () => {
        await expect(moveToFolder()).rejects.toThrow("You do not have permission to move this document");
        expect(mockFolderRepo.findById).not.toHaveBeenCalled();
        expectNoMutation();
      });

      it("cannot delete", async () => {
        await expect(remove()).rejects.toThrow("You do not have permission to delete this document");
        expectNoMutation();
      });
    },
  );

  describe("workspace VIEWER granted document EDITOR", () => {
    beforeEach(() => arrangeAccess("VIEWER", "EDITOR"));

    it("can rename", async () => {
      mockDocRepo.update.mockResolvedValue(makeDocument({ name: "Renamed" }));

      const result = await rename();

      expect(result.name).toBe("Renamed");
      expect(mockDocRepo.update).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID, { name: "Renamed" });
    });

    it("cannot move", async () => {
      await expect(moveToFolder()).rejects.toThrow(ForbiddenError);
      expectNoMutation();
    });

    it("cannot delete", async () => {
      await expect(remove()).rejects.toThrow(ForbiddenError);
      expectNoMutation();
    });
  });

  it.each([
    ["EDITOR", null],
    ["EDITOR", "EDITOR"],
    ["OWNER", "VIEWER"], // dormant override is ignored
    ["ADMIN", "VIEWER"], // dormant override is ignored
  ] as const)("workspace %s (override: %s) can rename, move and delete", async (workspaceRole, overrideRole) => {
    arrangeAccess(workspaceRole, overrideRole);
    mockDocRepo.update.mockResolvedValue(makeDocument({ name: "Renamed" }));
    mockFolderRepo.findById.mockResolvedValue(makeFolder());
    mockDocRepo.moveDocument.mockResolvedValue(makeDocument({ folderId: FOLDER_ID }));
    mockDocRepo.delete.mockResolvedValue(true);

    await expect(rename()).resolves.toMatchObject({ name: "Renamed" });
    await expect(moveToFolder()).resolves.toMatchObject({ folderId: FOLDER_ID });
    await expect(remove()).resolves.toEqual({ message: "Document deleted successfully" });

    expect(mockDocRepo.update).toHaveBeenCalledTimes(1);
    expect(mockDocRepo.moveDocument).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID, FOLDER_ID);
    expect(mockDocRepo.delete).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID, mockTransactionClient);
    expect(mockCommentRepo.deleteByTarget).toHaveBeenCalledWith(
      CommentTargetType.DOCUMENT,
      DOCUMENT_ID,
      mockTransactionClient,
    );
  });

  it.each([
    ["rename", rename],
    ["move", moveToFolder],
    ["delete", remove],
  ] as const)("%s by a non-member → 404 Workspace not found, nothing mutated", async (_op, run) => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(run()).rejects.toThrow(NotFoundError);
    await expect(run()).rejects.toThrow("Workspace not found");
    expectNoMutation();
  });

  it.each([
    ["rename", rename],
    ["move", moveToFolder],
    ["delete", remove],
  ] as const)("%s of a missing document → 404 Document not found, nothing mutated", async (_op, run) => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.findById.mockResolvedValue(null);

    await expect(run()).rejects.toThrow(NotFoundError);
    await expect(run()).rejects.toThrow("Document not found");
    expectNoMutation();
  });

  it("an authorized move still validates that the destination folder exists in the workspace", async () => {
    arrangeAccess("EDITOR", null);
    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(moveToFolder()).rejects.toThrow("Folder not found");

    expect(mockFolderRepo.findById).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID);
    expect(mockDocRepo.moveDocument).not.toHaveBeenCalled();
  });

  it("document creation authorization is unchanged (workspace role only)", async () => {
    // A document-level grant elsewhere does not let a workspace VIEWER create documents
    arrangeAccess("VIEWER", "EDITOR");

    await expect(
      service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Doc" }),
    ).rejects.toThrow("You do not have permission to modify documents in this workspace");
    expect(mockDocRepo.create).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// Unique document names per location (a folder, or the workspace root)
// ===========================================================================
describe("document names are unique per location", () => {
  const OTHER_DOCUMENT_ID = "doc-other";

  /** A P2002 as the unique name index raises it when a concurrent write wins the race. */
  function uniqueViolation() {
    return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
      code: "P2002",
      clientVersion: "7.10.0",
    });
  }

  beforeEach(() => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
  });

  describe("createDocument", () => {
    it("rejects a name another document already uses at the root with 409, creating nothing", async () => {
      mockDocRepo.findByNameInLocation.mockResolvedValue(
        makeDocument({ id: OTHER_DOCUMENT_ID, name: "Plan" }),
      );

      const attempt = service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "plan" });

      await expect(attempt).rejects.toThrow(ConflictError);
      await expect(attempt).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);
      expect(mockDocRepo.findByNameInLocation).toHaveBeenCalledWith(WORKSPACE_ID, null, "plan");
      expect(mockDocRepo.create).not.toHaveBeenCalled();
    });

    it("checks the name inside the target folder", async () => {
      mockFolderRepo.findById.mockResolvedValue(makeFolder());
      mockDocRepo.findByNameInLocation.mockResolvedValue(
        makeDocument({ id: OTHER_DOCUMENT_ID, name: "Plan", folderId: FOLDER_ID }),
      );

      await expect(
        service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Plan", folderId: FOLDER_ID }),
      ).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);
      expect(mockDocRepo.findByNameInLocation).toHaveBeenCalledWith(
        WORKSPACE_ID,
        FOLDER_ID,
        "Plan",
      );
      expect(mockDocRepo.create).not.toHaveBeenCalled();
    });

    it("maps a concurrent duplicate (P2002 from the unique index) to 409", async () => {
      mockDocRepo.create.mockRejectedValue(uniqueViolation());

      await expect(
        service.createDocument(WORKSPACE_ID, ACTOR_USER_ID, { name: "Plan" }),
      ).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);
    });
  });

  describe("renameDocument", () => {
    it("rejects a name another document in the same folder uses with 409, updating nothing", async () => {
      mockDocRepo.findById.mockResolvedValue(makeDocument({ folderId: FOLDER_ID }));
      mockDocRepo.findByNameInLocation.mockResolvedValue(
        makeDocument({ id: OTHER_DOCUMENT_ID, name: "Plan", folderId: FOLDER_ID }),
      );

      const attempt = service.renameDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, {
        name: "PLAN",
      });

      await expect(attempt).rejects.toThrow(ConflictError);
      await expect(attempt).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);
      expect(mockDocRepo.findByNameInLocation).toHaveBeenCalledWith(
        WORKSPACE_ID,
        FOLDER_ID,
        "PLAN",
      );
      expect(mockDocRepo.update).not.toHaveBeenCalled();
    });

    it("allows renaming a document to its own name in different case", async () => {
      mockDocRepo.findById.mockResolvedValue(makeDocument({ name: "notes" }));
      // The only match is the document itself
      mockDocRepo.findByNameInLocation.mockResolvedValue(makeDocument({ name: "notes" }));
      mockDocRepo.update.mockResolvedValue(makeDocument({ name: "Notes" }));

      const result = await service.renameDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, {
        name: "Notes",
      });

      expect(result.name).toBe("Notes");
      expect(mockDocRepo.update).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID, {
        name: "Notes",
      });
    });

    it("maps a concurrent duplicate (P2002 from the unique index) to 409", async () => {
      mockDocRepo.update.mockRejectedValue(uniqueViolation());

      await expect(
        service.renameDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { name: "Plan" }),
      ).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);
    });
  });

  describe("moveDocument", () => {
    it("rejects moving into a folder that already holds a document with this name, moving nothing", async () => {
      mockFolderRepo.findById.mockResolvedValue(makeFolder());
      mockDocRepo.findById.mockResolvedValue(makeDocument({ name: "Plan", folderId: null }));
      mockDocRepo.findByNameInLocation.mockResolvedValue(
        makeDocument({ id: OTHER_DOCUMENT_ID, name: "plan", folderId: FOLDER_ID }),
      );

      const attempt = service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, {
        folderId: FOLDER_ID,
      });

      await expect(attempt).rejects.toThrow(ConflictError);
      await expect(attempt).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);
      expect(mockDocRepo.findByNameInLocation).toHaveBeenCalledWith(
        WORKSPACE_ID,
        FOLDER_ID,
        "Plan",
      );
      expect(mockDocRepo.moveDocument).not.toHaveBeenCalled();
    });

    it("rejects moving to the root when the root already holds a document with this name", async () => {
      mockDocRepo.findById.mockResolvedValue(makeDocument({ name: "Plan", folderId: FOLDER_ID }));
      mockDocRepo.findByNameInLocation.mockResolvedValue(
        makeDocument({ id: OTHER_DOCUMENT_ID, name: "Plan", folderId: null }),
      );

      await expect(
        service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: null }),
      ).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);
      expect(mockDocRepo.findByNameInLocation).toHaveBeenCalledWith(WORKSPACE_ID, null, "Plan");
      expect(mockDocRepo.moveDocument).not.toHaveBeenCalled();
    });

    it("maps a concurrent duplicate (P2002 from the unique index) to 409", async () => {
      mockDocRepo.moveDocument.mockRejectedValue(uniqueViolation());

      await expect(
        service.moveDocument(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, { folderId: null }),
      ).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);
    });
  });
});

// ===========================================================================
// Shared With Me Service Tests
// ===========================================================================
describe("DocumentService - getSharedWithMe", () => {
  const SHARED_DOC_ID = "doc-shared-1";
  const RECIPIENT_USER_ID = "recipient-user-1";
  const SHARER_USER_ID = "sharer-user-1";
  const OWNER_USER_ID = "owner-user-1";

  function makeSharedRecord(overrides?: Partial<any>) {
    return {
      id: "access-1",
      documentId: SHARED_DOC_ID,
      userId: RECIPIENT_USER_ID,
      role: "VIEWER" as const,
      sharedById: SHARER_USER_ID,
      lastModifiedById: null,
      createdAt: new Date("2026-10-10T10:00:00.000Z"),
      updatedAt: new Date("2026-10-10T10:00:00.000Z"),
      document: {
        id: SHARED_DOC_ID,
        workspaceId: WORKSPACE_ID,
        folderId: null,
        name: "Shared Strategy Document",
        type: "DOCUMENT" as const,
        createdById: OWNER_USER_ID,
        createdAt: new Date("2026-09-01T10:00:00.000Z"),
        updatedAt: new Date("2026-10-15T12:00:00.000Z"),
        createdBy: {
          id: OWNER_USER_ID,
          name: "Alice Owner",
          email: "alice@example.com",
        },
      },
      sharedBy: {
        id: SHARER_USER_ID,
        name: "Bob Sharer",
        email: "bob@example.com",
      },
      ...overrides,
    };
  }

  it("lists shared documents successfully with default query parameters", async () => {
    const mockRecord = makeSharedRecord();
    mockDocRepo.findSharedWithMe.mockResolvedValue([mockRecord]);
    mockDocRepo.countSharedWithMe.mockResolvedValue(1);

    const result = await service.getSharedWithMe(RECIPIENT_USER_ID);

    expect(mockDocRepo.findSharedWithMe).toHaveBeenCalledWith(RECIPIENT_USER_ID, {
      search: undefined,
      sortBy: "sharedAt",
      sortOrder: "desc",
      skip: 0,
      take: 20,
    });
    expect(mockDocRepo.countSharedWithMe).toHaveBeenCalledWith(RECIPIENT_USER_ID, undefined);

    expect(result).toEqual({
      documents: [
        {
          documentId: SHARED_DOC_ID,
          workspaceId: WORKSPACE_ID,
          name: "Shared Strategy Document",
          type: "DOCUMENT",
          owner: {
            id: OWNER_USER_ID,
            name: "Alice Owner",
            email: "alice@example.com",
          },
          sharedBy: {
            id: SHARER_USER_ID,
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
    });
  });

  it("calculates pagination (skip and take) accurately from page and limit", async () => {
    mockDocRepo.findSharedWithMe.mockResolvedValue([]);
    mockDocRepo.countSharedWithMe.mockResolvedValue(45);

    const result = await service.getSharedWithMe(RECIPIENT_USER_ID, {
      page: 3,
      limit: 15,
      sortBy: "sharedAt",
      sortOrder: "desc",
    });

    // skip = (3 - 1) * 15 = 30, take = 15
    expect(mockDocRepo.findSharedWithMe).toHaveBeenCalledWith(
      RECIPIENT_USER_ID,
      expect.objectContaining({
        skip: 30,
        take: 15,
      }),
    );
    expect(result.page).toBe(3);
    expect(result.limit).toBe(15);
  });

  it("forwards search query to both findSharedWithMe and countSharedWithMe", async () => {
    mockDocRepo.findSharedWithMe.mockResolvedValue([]);
    mockDocRepo.countSharedWithMe.mockResolvedValue(2);

    await service.getSharedWithMe(RECIPIENT_USER_ID, {
      page: 1,
      limit: 20,
      search: "Architecture Spec",
      sortBy: "sharedAt",
      sortOrder: "desc",
    });

    expect(mockDocRepo.findSharedWithMe).toHaveBeenCalledWith(
      RECIPIENT_USER_ID,
      expect.objectContaining({
        search: "Architecture Spec",
      }),
    );
    expect(mockDocRepo.countSharedWithMe).toHaveBeenCalledWith(
      RECIPIENT_USER_ID,
      "Architecture Spec",
    );
  });

  it("forwards sortBy and sortOrder parameters accurately", async () => {
    mockDocRepo.findSharedWithMe.mockResolvedValue([]);
    mockDocRepo.countSharedWithMe.mockResolvedValue(0);

    await service.getSharedWithMe(RECIPIENT_USER_ID, {
      page: 1,
      limit: 20,
      sortBy: "updatedAt",
      sortOrder: "asc",
    });

    expect(mockDocRepo.findSharedWithMe).toHaveBeenCalledWith(
      RECIPIENT_USER_ID,
      expect.objectContaining({
        sortBy: "updatedAt",
        sortOrder: "asc",
      }),
    );
  });

  it("calculates totalPages accurately across different page sizes and totals", async () => {
    mockDocRepo.findSharedWithMe.mockResolvedValue([]);

    // 45 items with limit 20 -> 3 pages
    mockDocRepo.countSharedWithMe.mockResolvedValueOnce(45);
    const res1 = await service.getSharedWithMe(RECIPIENT_USER_ID, {
      page: 1,
      limit: 20,
      sortBy: "sharedAt",
      sortOrder: "desc",
    });
    expect(res1.total).toBe(45);
    expect(res1.totalPages).toBe(3);

    // Exactly 40 items with limit 20 -> 2 pages
    mockDocRepo.countSharedWithMe.mockResolvedValueOnce(40);
    const res2 = await service.getSharedWithMe(RECIPIENT_USER_ID, {
      page: 1,
      limit: 20,
      sortBy: "sharedAt",
      sortOrder: "desc",
    });
    expect(res2.total).toBe(40);
    expect(res2.totalPages).toBe(2);

    // 0 items -> 0 pages
    mockDocRepo.countSharedWithMe.mockResolvedValueOnce(0);
    const res3 = await service.getSharedWithMe(RECIPIENT_USER_ID, {
      page: 1,
      limit: 20,
      sortBy: "sharedAt",
      sortOrder: "desc",
    });
    expect(res3.total).toBe(0);
    expect(res3.totalPages).toBe(0);
  });

  it("returns empty result structure when no direct shares exist", async () => {
    mockDocRepo.findSharedWithMe.mockResolvedValue([]);
    mockDocRepo.countSharedWithMe.mockResolvedValue(0);

    const result = await service.getSharedWithMe("user-with-no-shares");

    expect(result).toEqual({
      documents: [],
      total: 0,
      page: 1,
      limit: 20,
      totalPages: 0,
    });
  });

  it("propagates repository errors from findSharedWithMe consistently", async () => {
    const dbError = new Error("Database connection lost");
    mockDocRepo.findSharedWithMe.mockRejectedValue(dbError);
    mockDocRepo.countSharedWithMe.mockResolvedValue(0);

    await expect(service.getSharedWithMe(RECIPIENT_USER_ID)).rejects.toThrow(
      "Database connection lost",
    );
  });

  it("propagates repository errors from countSharedWithMe consistently", async () => {
    const dbError = new Error("Database count failed");
    mockDocRepo.findSharedWithMe.mockResolvedValue([]);
    mockDocRepo.countSharedWithMe.mockRejectedValue(dbError);

    await expect(service.getSharedWithMe(RECIPIENT_USER_ID)).rejects.toThrow(
      "Database count failed",
    );
  });

  it("ensures the authenticated user ID is passed to both repository methods", async () => {
    const AUTH_USER_ID = "authenticated-actor-uuid-1234";
    mockDocRepo.findSharedWithMe.mockResolvedValue([]);
    mockDocRepo.countSharedWithMe.mockResolvedValue(0);

    await service.getSharedWithMe(AUTH_USER_ID);

    expect(mockDocRepo.findSharedWithMe).toHaveBeenCalledWith(
      AUTH_USER_ID,
      expect.anything(),
    );
    expect(mockDocRepo.countSharedWithMe).toHaveBeenCalledWith(
      AUTH_USER_ID,
      undefined,
    );
  });
});


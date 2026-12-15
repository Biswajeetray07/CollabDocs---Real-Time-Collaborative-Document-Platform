import { describe, it, expect, vi, beforeEach } from "vitest";
import { FolderService } from "./folder.service.js";
import { folderRepository } from "./folder.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { documentRepository } from "../documents/document.repository.js";
import { documentAccessRepository } from "../document-access/document-access.repository.js";
import { commentRepository } from "../comments/comment.repository.js";
import { prisma } from "../../lib/prisma.js";
import { NotFoundError, ForbiddenError, ConflictError } from "../../errors/app.error.js";
import { Prisma, CommentTargetType } from "../../generated/prisma/client.js";

// ---------------------------------------------------------------------------
// Mock all repository modules
// ---------------------------------------------------------------------------
vi.mock("./folder.repository.js", () => ({
  folderRepository: {
    create: vi.fn(),
    findById: vi.fn(),
    findByWorkspace: vi.fn(),
    findByNameAndParent: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    moveFolder: vi.fn(),
    findSubtreeFolderIds: vi.fn(),
    lockFoldersForUpdate: vi.fn(),
  },
}));

vi.mock("../memberships/membership.repository.js", () => ({
  membershipRepository: {
    findMembership: vi.fn(),
    lockMembershipForUpdate: vi.fn(),
  },
}));

vi.mock("../documents/document.repository.js", () => ({
  documentRepository: {
    lockIdsByFolderIdsForUpdate: vi.fn(),
  },
}));

// deleteFolder authorizes through the REAL DocumentAccessService calculation; only the
// override lookup it performs is mocked.
vi.mock("../document-access/document-access.repository.js", () => ({
  documentAccessRepository: {
    findByUserAndDocumentIds: vi.fn(),
  },
}));

vi.mock("../comments/comment.repository.js", () => ({
  commentRepository: {
    deleteByTargets: vi.fn(),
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
const mockFolderRepo = vi.mocked(folderRepository);
const mockMemberRepo = vi.mocked(membershipRepository);
const mockDocRepo = vi.mocked(documentRepository);
const mockDocAccessRepo = vi.mocked(documentAccessRepository);
const mockCommentRepo = vi.mocked(commentRepository);
const mockPrisma = vi.mocked(prisma);
const fakeTx = { _isTx: true } as unknown as Prisma.TransactionClient;

// ---------------------------------------------------------------------------
// Shared test fixtures
// ---------------------------------------------------------------------------
const WORKSPACE_ID = "ws-001";
const ACTOR_USER_ID = "user-actor";
const FOLDER_ID = "folder-001";
const PARENT_FOLDER_ID = "folder-parent";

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

/** Factory: create a folder record. */
function makeFolder(overrides?: {
  id?: string;
  name?: string;
  parentFolderId?: string | null;
}) {
  return {
    id: overrides?.id ?? FOLDER_ID,
    workspaceId: WORKSPACE_ID,
    name: overrides?.name ?? "Test Folder",
    parentFolderId: overrides?.parentFolderId ?? null,
    createdById: ACTOR_USER_ID,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

// ---------------------------------------------------------------------------
// Service instance under test
// ---------------------------------------------------------------------------
const service = new FolderService();

beforeEach(() => {
  vi.resetAllMocks();

  // deleteFolder runs its callback with one stable fake transaction client.
  mockPrisma.$transaction.mockImplementation(
    (async (callback: (tx: Prisma.TransactionClient) => Promise<unknown>) =>
      callback(fakeTx)) as unknown as typeof prisma.$transaction,
  );
  // deleteFolder defaults: an existing, empty folder with no descendants.
  mockMemberRepo.lockMembershipForUpdate.mockResolvedValue({ id: `membership-${ACTOR_USER_ID}` });
  mockFolderRepo.findSubtreeFolderIds.mockResolvedValue([FOLDER_ID]);
  mockFolderRepo.lockFoldersForUpdate.mockResolvedValue([FOLDER_ID]);
  mockFolderRepo.delete.mockResolvedValue(true);
  mockDocRepo.lockIdsByFolderIdsForUpdate.mockResolvedValue([]);
  mockDocAccessRepo.findByUserAndDocumentIds.mockResolvedValue([]);
  mockCommentRepo.deleteByTargets.mockResolvedValue(0);
});

// ===========================================================================
// 1. Non-member → 404 "Workspace not found"
// ===========================================================================
describe("Non-member authorization", () => {
  it("createFolder rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Folder" }),
    ).rejects.toThrow(NotFoundError);

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Folder" }),
    ).rejects.toThrow("Workspace not found");
  });

  it("listFolders rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.listFolders(WORKSPACE_ID, ACTOR_USER_ID),
    ).rejects.toThrow(NotFoundError);
  });

  it("getFolder rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.getFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID),
    ).rejects.toThrow(NotFoundError);
  });

  it("renameFolder rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.renameFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { name: "New" }),
    ).rejects.toThrow(NotFoundError);
  });

  it("moveFolder rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.moveFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { parentFolderId: null }),
    ).rejects.toThrow(NotFoundError);
  });

  it("deleteFolder rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID),
    ).rejects.toThrow(NotFoundError);
  });
});

// ===========================================================================
// 2. VIEWER cannot mutate folders
// ===========================================================================
describe("VIEWER is forbidden from mutation operations", () => {
  it("createFolder throws ForbiddenError for VIEWER", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Folder" }),
    ).rejects.toThrow(ForbiddenError);

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Folder" }),
    ).rejects.toThrow("You do not have permission to modify folders in this workspace");
  });

  it("renameFolder throws ForbiddenError for VIEWER", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));

    await expect(
      service.renameFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { name: "New" }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("moveFolder throws ForbiddenError for VIEWER", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));

    await expect(
      service.moveFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { parentFolderId: null }),
    ).rejects.toThrow(ForbiddenError);
  });

  it("deleteFolder throws ForbiddenError for VIEWER", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));

    await expect(
      service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID),
    ).rejects.toThrow(ForbiddenError);
  });
});

// ===========================================================================
// 3. OWNER, ADMIN, EDITOR can mutate folders
// ===========================================================================
describe("OWNER, ADMIN, EDITOR can mutate folders", () => {
  it.each(["OWNER", "ADMIN", "EDITOR"] as const)(
    "%s can create a folder",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockFolderRepo.create.mockResolvedValue(makeFolder());

      const result = await service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Test Folder" });
      expect(result.id).toBe(FOLDER_ID);
      expect(result.name).toBe("Test Folder");
    },
  );

  it.each(["OWNER", "ADMIN", "EDITOR"] as const)(
    "%s can rename a folder",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockFolderRepo.findById.mockResolvedValue(makeFolder());
      const updated = makeFolder({ name: "Renamed" });
      mockFolderRepo.update.mockResolvedValue(updated);

      const result = await service.renameFolder(
        WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { name: "Renamed" },
      );
      expect(result.name).toBe("Renamed");
    },
  );

  it.each(["OWNER", "ADMIN", "EDITOR"] as const)(
    "%s can delete a folder",
    async (role) => {
      // beforeEach defaults: an existing empty folder with no descendants.
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));

      const result = await service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);
      expect(result.message).toBe("Folder deleted successfully");
    },
  );

  it.each(["OWNER", "ADMIN", "EDITOR"] as const)(
    "%s can move a folder",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      const moved = makeFolder({ parentFolderId: PARENT_FOLDER_ID });
      mockFolderRepo.moveFolder.mockResolvedValue(moved);

      const result = await service.moveFolder(
        WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { parentFolderId: PARENT_FOLDER_ID },
      );
      expect(result.parentFolderId).toBe(PARENT_FOLDER_ID);
    },
  );
});

// ===========================================================================
// 4. Any member role can read folders
// ===========================================================================
describe("Any member role can read folders", () => {
  it.each(["OWNER", "ADMIN", "EDITOR", "VIEWER"] as const)(
    "%s can call listFolders",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockFolderRepo.findByWorkspace.mockResolvedValue([makeFolder()]);

      const result = await service.listFolders(WORKSPACE_ID, ACTOR_USER_ID);
      expect(result).toHaveLength(1);
    },
  );

  it.each(["OWNER", "ADMIN", "EDITOR", "VIEWER"] as const)(
    "%s can call getFolder",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockFolderRepo.findById.mockResolvedValue(makeFolder());

      const result = await service.getFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);
      expect(result.id).toBe(FOLDER_ID);
    },
  );
});

// ===========================================================================
// 5. createFolder — parent folder validation
// ===========================================================================
describe("createFolder — parent folder validation", () => {
  it("creates a root-level folder when no parentFolderId is provided", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.create.mockResolvedValue(makeFolder());

    const result = await service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Root Folder" });

    expect(mockFolderRepo.create).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      name: "Root Folder",
      parentFolderId: null,
      createdById: ACTOR_USER_ID,
    });
    expect(result.parentFolderId).toBeNull();
  });

  it("creates a nested folder inside a valid parent", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findById.mockResolvedValue(makeFolder({ id: PARENT_FOLDER_ID }));
    const nested = makeFolder({ parentFolderId: PARENT_FOLDER_ID });
    mockFolderRepo.create.mockResolvedValue(nested);

    const result = await service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, {
      name: "Nested Folder",
      parentFolderId: PARENT_FOLDER_ID,
    });

    expect(mockFolderRepo.findById).toHaveBeenCalledWith(WORKSPACE_ID, PARENT_FOLDER_ID);
    expect(result.parentFolderId).toBe(PARENT_FOLDER_ID);
  });

  it("throws 404 when parentFolderId points to a nonexistent folder", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, {
        name: "Folder",
        parentFolderId: "nonexistent-parent",
      }),
    ).rejects.toThrow(NotFoundError);

    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, {
        name: "Folder",
        parentFolderId: "nonexistent-parent",
      }),
    ).rejects.toThrow("Parent folder not found");
  });

  it("does not validate parent folder when parentFolderId is not provided", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.create.mockResolvedValue(makeFolder());

    await service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Folder" });

    expect(mockFolderRepo.findById).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// 6. listFolders — parentFolderId filtering
// ===========================================================================
describe("listFolders — parentFolderId filtering", () => {
  it("lists all folders when parentFolderId is not specified", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockFolderRepo.findByWorkspace.mockResolvedValue([
      makeFolder({ id: "f-1" }),
      makeFolder({ id: "f-2" }),
    ]);

    const result = await service.listFolders(WORKSPACE_ID, ACTOR_USER_ID);

    expect(result).toHaveLength(2);
    expect(mockFolderRepo.findByWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, undefined);
  });

  it("lists folders filtered by a valid parentFolderId", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockFolderRepo.findByWorkspace.mockResolvedValue([
      makeFolder({ id: "child-1", parentFolderId: PARENT_FOLDER_ID }),
    ]);

    const result = await service.listFolders(WORKSPACE_ID, ACTOR_USER_ID, PARENT_FOLDER_ID);

    expect(mockFolderRepo.findByWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, PARENT_FOLDER_ID);
    expect(result).toHaveLength(1);
  });

  it("lists root-level folders when parentFolderId is null", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findByWorkspace.mockResolvedValue([]);

    const result = await service.listFolders(WORKSPACE_ID, ACTOR_USER_ID, null);

    expect(mockFolderRepo.findByWorkspace).toHaveBeenCalledWith(WORKSPACE_ID, null);
    expect(result).toHaveLength(0);
  });
});

// ===========================================================================
// 7. getFolder — folder not found
// ===========================================================================
describe("getFolder — folder not found", () => {
  it("throws 404 when folder does not exist in the workspace", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.getFolder(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent-folder"),
    ).rejects.toThrow(NotFoundError);

    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.getFolder(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent-folder"),
    ).rejects.toThrow("Folder not found");
  });
});

// ===========================================================================
// 8. renameFolder — full behavior
// ===========================================================================
describe("renameFolder", () => {
  it("renames an existing folder", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockFolderRepo.findById.mockResolvedValue(makeFolder());
    const updated = makeFolder({ name: "Renamed Folder" });
    mockFolderRepo.update.mockResolvedValue(updated);

    const result = await service.renameFolder(
      WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { name: "Renamed Folder" },
    );

    expect(result.name).toBe("Renamed Folder");
    expect(mockFolderRepo.update).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, { name: "Renamed Folder" });
  });

  it("throws 404 when folder does not exist (findById check)", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.renameFolder(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent", { name: "New" }),
    ).rejects.toThrow("Folder not found");

    // update should never have been called
    expect(mockFolderRepo.update).not.toHaveBeenCalled();
  });

  it("throws 404 when update returns null (concurrent deletion)", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
    mockFolderRepo.findById.mockResolvedValue(makeFolder());
    mockFolderRepo.update.mockResolvedValue(null);

    await expect(
      service.renameFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { name: "New" }),
    ).rejects.toThrow("Folder not found");
  });
});

// ===========================================================================
// 9. moveFolder — delegates to repository transactional move
// ===========================================================================
describe("moveFolder", () => {
  it("moves a folder to a new parent via repository.moveFolder", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    const moved = makeFolder({ parentFolderId: PARENT_FOLDER_ID });
    mockFolderRepo.moveFolder.mockResolvedValue(moved);

    const result = await service.moveFolder(
      WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { parentFolderId: PARENT_FOLDER_ID },
    );

    expect(mockFolderRepo.moveFolder).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, PARENT_FOLDER_ID);
    expect(result.parentFolderId).toBe(PARENT_FOLDER_ID);
  });

  it("moves a folder to workspace root (parentFolderId = null)", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
    const moved = makeFolder({ parentFolderId: null });
    mockFolderRepo.moveFolder.mockResolvedValue(moved);

    const result = await service.moveFolder(
      WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { parentFolderId: null },
    );

    expect(mockFolderRepo.moveFolder).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, null);
    expect(result.parentFolderId).toBeNull();
  });

  it("propagates NotFoundError from repository when folder does not exist", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockFolderRepo.moveFolder.mockRejectedValue(new NotFoundError("Folder not found"));

    await expect(
      service.moveFolder(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent", { parentFolderId: null }),
    ).rejects.toThrow("Folder not found");
  });

  it("propagates NotFoundError from repository when parent folder does not exist", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.moveFolder.mockRejectedValue(new NotFoundError("Parent folder not found"));

    await expect(
      service.moveFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { parentFolderId: "bad-parent" }),
    ).rejects.toThrow("Parent folder not found");
  });
});

// ===========================================================================
// 10. deleteFolder — full behavior
// ===========================================================================
describe("deleteFolder", () => {
  it("deletes an existing folder and returns success message", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));

    const result = await service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);

    expect(result).toEqual({ message: "Folder deleted successfully" });
    expect(mockFolderRepo.delete).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, fakeTx);
  });

  it("throws 404 when deleting a nonexistent folder", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
    mockFolderRepo.findSubtreeFolderIds.mockResolvedValue([]); // root not found

    const promise = service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, "nonexistent");
    await expect(promise).rejects.toThrow(NotFoundError);
    await expect(promise).rejects.toThrow("Folder not found");
  });

  it("verifies folder existence before locking or deleting", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findSubtreeFolderIds.mockResolvedValue([]);

    await expect(
      service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID),
    ).rejects.toThrow(NotFoundError);

    expect(mockFolderRepo.lockFoldersForUpdate).not.toHaveBeenCalled();
    expect(mockFolderRepo.delete).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// 11. Tenant isolation — workspaceId passed to every repository call
// ===========================================================================
describe("Tenant isolation — workspaceId passed to every repository call", () => {
  it("createFolder passes workspaceId to folderRepository.create", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.create.mockResolvedValue(makeFolder());

    await service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Folder" });

    expect(mockFolderRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ workspaceId: WORKSPACE_ID }),
    );
  });

  it("getFolder passes workspaceId to folderRepository.findById", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockFolderRepo.findById.mockResolvedValue(makeFolder());

    await service.getFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);

    expect(mockFolderRepo.findById).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID);
  });

  it("moveFolder passes workspaceId to folderRepository.moveFolder", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.moveFolder.mockResolvedValue(makeFolder({ parentFolderId: null }));

    await service.moveFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { parentFolderId: null });

    expect(mockFolderRepo.moveFolder).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, null);
  });

  it("deleteFolder passes workspaceId to every folder/document repository call", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));

    await service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);

    expect(mockMemberRepo.lockMembershipForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, ACTOR_USER_ID, fakeTx);
    expect(mockFolderRepo.findSubtreeFolderIds).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, fakeTx);
    expect(mockFolderRepo.lockFoldersForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, [FOLDER_ID], fakeTx);
    expect(mockDocRepo.lockIdsByFolderIdsForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, [FOLDER_ID], fakeTx);
    expect(mockFolderRepo.delete).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, fakeTx);
  });
});

// ===========================================================================
// 12. DTO mapping correctness
// ===========================================================================
describe("DTO mapping", () => {
  it("createFolder returns a properly shaped FolderDTO", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockFolderRepo.create.mockResolvedValue(makeFolder());

    const result = await service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Test Folder" });

    expect(result).toEqual({
      id: FOLDER_ID,
      workspaceId: WORKSPACE_ID,
      parentFolderId: null,
      name: "Test Folder",
      createdById: ACTOR_USER_ID,
      createdAt: NOW,
      updatedAt: NOW,
    });
  });

  it("getFolder returns a properly shaped FolderDTO", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockFolderRepo.findById.mockResolvedValue(makeFolder());

    const result = await service.getFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);

    expect(result).toHaveProperty("id", FOLDER_ID);
    expect(result).toHaveProperty("workspaceId", WORKSPACE_ID);
    expect(result).toHaveProperty("parentFolderId", null);
    expect(result).toHaveProperty("name", "Test Folder");
    expect(result).toHaveProperty("createdById", ACTOR_USER_ID);
    expect(result.createdAt).toBeInstanceOf(Date);
    expect(result.updatedAt).toBeInstanceOf(Date);
  });

  it("listFolders returns an array of FolderDTOs", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findByWorkspace.mockResolvedValue([
      makeFolder({ id: "f-a", name: "Folder A" }),
      makeFolder({ id: "f-b", name: "Folder B" }),
    ]);

    const result = await service.listFolders(WORKSPACE_ID, ACTOR_USER_ID);

    expect(result).toHaveLength(2);
    expect(result[0].id).toBe("f-a");
    expect(result[0].name).toBe("Folder A");
    expect(result[1].id).toBe("f-b");
    expect(result[1].name).toBe("Folder B");
  });

  it("listFolders returns empty array when workspace has no folders", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockFolderRepo.findByWorkspace.mockResolvedValue([]);

    const result = await service.listFolders(WORKSPACE_ID, ACTOR_USER_ID);

    expect(result).toEqual([]);
  });
});

// ===========================================================================
// 13. createdById tracking
// ===========================================================================
describe("createdById tracking", () => {
  it("createFolder sets createdById to the actor's userId", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.create.mockResolvedValue(makeFolder());

    await service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Folder" });

    expect(mockFolderRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({ createdById: ACTOR_USER_ID }),
    );
  });
});

// ===========================================================================
// 14. Guard ordering — membership checked before any repository operation
// ===========================================================================
describe("Guard ordering", () => {
  it("membership is checked before folder creation", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Folder" }),
    ).rejects.toThrow(NotFoundError);

    expect(mockFolderRepo.create).not.toHaveBeenCalled();
  });

  it("role is checked before folder mutation", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));

    await expect(
      service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID),
    ).rejects.toThrow(ForbiddenError);

    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expect(mockFolderRepo.findById).not.toHaveBeenCalled();
    expect(mockFolderRepo.delete).not.toHaveBeenCalled();
  });

  it("parent folder existence is validated before folder creation inside a parent", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findById.mockResolvedValue(null);

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, {
        name: "Folder",
        parentFolderId: "bad-parent",
      }),
    ).rejects.toThrow("Parent folder not found");

    expect(mockFolderRepo.create).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// 15. Duplicate folder name enforcement (409 Conflict)
// ===========================================================================
describe("Duplicate folder name enforcement (409 Conflict)", () => {
  describe("createFolder duplicate checks", () => {
    it("rejects duplicate folder name at workspace root (parentFolderId = null)", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
      mockFolderRepo.findByNameAndParent.mockResolvedValue(
        makeFolder({ name: "Documents", parentFolderId: null }),
      );

      await expect(
        service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Documents" }),
      ).rejects.toThrow(ConflictError);

      await expect(
        service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Documents" }),
      ).rejects.toThrow("A folder with this name already exists in this location");

      expect(mockFolderRepo.findByNameAndParent).toHaveBeenCalledWith(
        WORKSPACE_ID,
        null,
        "Documents",
      );
      expect(mockFolderRepo.create).not.toHaveBeenCalled();
    });

    it("rejects duplicate folder name under the same parent folder", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
      mockFolderRepo.findById.mockResolvedValue(makeFolder({ id: PARENT_FOLDER_ID }));
      mockFolderRepo.findByNameAndParent.mockResolvedValue(
        makeFolder({ name: "Subfolder", parentFolderId: PARENT_FOLDER_ID }),
      );

      await expect(
        service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, {
          name: "Subfolder",
          parentFolderId: PARENT_FOLDER_ID,
        }),
      ).rejects.toThrow(ConflictError);

      expect(mockFolderRepo.findByNameAndParent).toHaveBeenCalledWith(
        WORKSPACE_ID,
        PARENT_FOLDER_ID,
        "Subfolder",
      );
      expect(mockFolderRepo.create).not.toHaveBeenCalled();
    });

    it("enforces case-insensitive duplicate name rejection and trims whitespace", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
      mockFolderRepo.findByNameAndParent.mockResolvedValue(
        makeFolder({ name: "Reports", parentFolderId: null }),
      );

      await expect(
        service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "   reports   " }),
      ).rejects.toThrow(ConflictError);

      expect(mockFolderRepo.findByNameAndParent).toHaveBeenCalledWith(
        WORKSPACE_ID,
        null,
        "reports",
      );
      expect(mockFolderRepo.create).not.toHaveBeenCalled();
    });

    it("allows same name under different parents", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
      mockFolderRepo.findById.mockResolvedValue(makeFolder({ id: "other-parent" }));
      // No folder with this name under 'other-parent'
      mockFolderRepo.findByNameAndParent.mockResolvedValue(null);
      const created = makeFolder({ name: "Documents", parentFolderId: "other-parent" });
      mockFolderRepo.create.mockResolvedValue(created);

      const result = await service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, {
        name: "Documents",
        parentFolderId: "other-parent",
      });

      expect(result.name).toBe("Documents");
      expect(result.parentFolderId).toBe("other-parent");
      expect(mockFolderRepo.create).toHaveBeenCalledWith({
        workspaceId: WORKSPACE_ID,
        name: "Documents",
        parentFolderId: "other-parent",
        createdById: ACTOR_USER_ID,
      });
    });

    it("catches Prisma P2002 unique constraint error on concurrent create and throws ConflictError", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
      mockFolderRepo.findByNameAndParent.mockResolvedValue(null);

      const p2002 = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "7.10.0",
      });
      mockFolderRepo.create.mockRejectedValue(p2002);

      await expect(
        service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Concurrent Folder" }),
      ).rejects.toThrow(ConflictError);
    });
  });

  describe("renameFolder duplicate checks", () => {
    it("rejects renaming to a name already existing under the same parent", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
      // The folder being renamed
      mockFolderRepo.findById.mockResolvedValue(
        makeFolder({ id: FOLDER_ID, name: "Old Name", parentFolderId: PARENT_FOLDER_ID }),
      );
      // Another folder exists with the target name under the same parent
      mockFolderRepo.findByNameAndParent.mockResolvedValue(
        makeFolder({ id: "another-folder", name: "New Name", parentFolderId: PARENT_FOLDER_ID }),
      );

      await expect(
        service.renameFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { name: "New Name" }),
      ).rejects.toThrow(ConflictError);

      expect(mockFolderRepo.findByNameAndParent).toHaveBeenCalledWith(
        WORKSPACE_ID,
        PARENT_FOLDER_ID,
        "New Name",
      );
      expect(mockFolderRepo.update).not.toHaveBeenCalled();
    });

    it("rejects renaming case-insensitively and with trimmed whitespace", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
      mockFolderRepo.findById.mockResolvedValue(
        makeFolder({ id: FOLDER_ID, name: "Folder A", parentFolderId: null }),
      );
      mockFolderRepo.findByNameAndParent.mockResolvedValue(
        makeFolder({ id: "another-folder", name: "folder b", parentFolderId: null }),
      );

      await expect(
        service.renameFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { name: "  FOLDER B  " }),
      ).rejects.toThrow(ConflictError);

      expect(mockFolderRepo.findByNameAndParent).toHaveBeenCalledWith(
        WORKSPACE_ID,
        null,
        "FOLDER B",
      );
      expect(mockFolderRepo.update).not.toHaveBeenCalled();
    });

    it("allows renaming to the same name or casing change for the folder itself", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
      const currentFolder = makeFolder({ id: FOLDER_ID, name: "folder a", parentFolderId: null });
      mockFolderRepo.findById.mockResolvedValue(currentFolder);
      // findByNameAndParent returns the folder itself
      mockFolderRepo.findByNameAndParent.mockResolvedValue(currentFolder);
      const updated = makeFolder({ id: FOLDER_ID, name: "Folder A", parentFolderId: null });
      mockFolderRepo.update.mockResolvedValue(updated);

      const result = await service.renameFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, {
        name: "Folder A",
      });

      expect(result.name).toBe("Folder A");
      expect(mockFolderRepo.update).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, {
        name: "Folder A",
      });
    });

    it("catches Prisma P2002 error on rename update and throws ConflictError", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
      mockFolderRepo.findById.mockResolvedValue(makeFolder({ id: FOLDER_ID }));
      mockFolderRepo.findByNameAndParent.mockResolvedValue(null);

      const p2002 = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "7.10.0",
      });
      mockFolderRepo.update.mockRejectedValue(p2002);

      await expect(
        service.renameFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, { name: "Colliding Name" }),
      ).rejects.toThrow(ConflictError);
    });
  });

  describe("moveFolder duplicate checks", () => {
    it("rejects moving a folder into a target parent that already has a folder with the same name", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
      mockFolderRepo.moveFolder.mockRejectedValue(
        new ConflictError("A folder with this name already exists in this location"),
      );

      await expect(
        service.moveFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, {
          parentFolderId: PARENT_FOLDER_ID,
        }),
      ).rejects.toThrow(ConflictError);

      await expect(
        service.moveFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, {
          parentFolderId: PARENT_FOLDER_ID,
        }),
      ).rejects.toThrow("A folder with this name already exists in this location");

      expect(mockFolderRepo.moveFolder).toHaveBeenCalledWith(
        WORKSPACE_ID,
        FOLDER_ID,
        PARENT_FOLDER_ID,
      );
    });

    it("allows moving when target parent does not contain a folder with that name", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
      mockFolderRepo.findById.mockResolvedValue(
        makeFolder({ id: FOLDER_ID, name: "Projects", parentFolderId: null }),
      );
      mockFolderRepo.findByNameAndParent.mockResolvedValue(null);
      const moved = makeFolder({ id: FOLDER_ID, name: "Projects", parentFolderId: PARENT_FOLDER_ID });
      mockFolderRepo.moveFolder.mockResolvedValue(moved);

      const result = await service.moveFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, {
        parentFolderId: PARENT_FOLDER_ID,
      });

      expect(result.parentFolderId).toBe(PARENT_FOLDER_ID);
      expect(mockFolderRepo.moveFolder).toHaveBeenCalledWith(
        WORKSPACE_ID,
        FOLDER_ID,
        PARENT_FOLDER_ID,
      );
    });

    it("catches Prisma P2002 error during moveFolder and throws ConflictError", async () => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
      mockFolderRepo.findById.mockResolvedValue(
        makeFolder({ id: FOLDER_ID, name: "Projects", parentFolderId: null }),
      );
      mockFolderRepo.findByNameAndParent.mockResolvedValue(null);

      const p2002 = new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "7.10.0",
      });
      mockFolderRepo.moveFolder.mockRejectedValue(p2002);

      await expect(
        service.moveFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID, {
          parentFolderId: PARENT_FOLDER_ID,
        }),
      ).rejects.toThrow(ConflictError);
    });
  });
});

// ===========================================================================
// 16. DATA-04: folder deletion requires canDelete on every descendant document
// ===========================================================================
describe("DATA-04: all-or-nothing folder deletion", () => {
  const RESTRICTED_MESSAGE =
    "You do not have permission to delete one or more documents in this folder";
  type Role = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
  type DocRole = "VIEWER" | "COMMENTER" | "EDITOR";

  function arrangeDelete(opts: {
    role?: Role;
    subtree?: string[];
    rediscovered?: string[];
    documentIds?: string[];
    overrides?: { documentId: string; role: DocRole }[];
  } = {}) {
    const subtree = opts.subtree ?? [FOLDER_ID];
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, opts.role ?? "EDITOR"));
    mockFolderRepo.findSubtreeFolderIds
      .mockResolvedValueOnce(subtree)
      .mockResolvedValueOnce(opts.rediscovered ?? subtree);
    mockFolderRepo.lockFoldersForUpdate.mockResolvedValue(subtree);
    mockDocRepo.lockIdsByFolderIdsForUpdate.mockResolvedValue(opts.documentIds ?? []);
    mockDocAccessRepo.findByUserAndDocumentIds.mockResolvedValue((opts.overrides ?? []) as any);
  }

  function expectNothingDeleted() {
    expect(mockCommentRepo.deleteByTargets).not.toHaveBeenCalled();
    expect(mockFolderRepo.delete).not.toHaveBeenCalled();
  }

  // 1 + 13
  it("workspace EDITOR deletes a folder whose documents are all inherited-deletable; comments for every document are cleaned up", async () => {
    arrangeDelete({
      subtree: [FOLDER_ID, "sub-1"],
      documentIds: ["doc-a", "doc-b", "doc-c"],
    });

    const result = await service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);

    expect(result).toEqual({ message: "Folder deleted successfully" });
    expect(mockDocAccessRepo.findByUserAndDocumentIds).toHaveBeenCalledWith(
      ACTOR_USER_ID, ["doc-a", "doc-b", "doc-c"], fakeTx,
    );
    expect(mockCommentRepo.deleteByTargets).toHaveBeenCalledOnce();
    expect(mockCommentRepo.deleteByTargets).toHaveBeenCalledWith(
      CommentTargetType.DOCUMENT, ["doc-a", "doc-b", "doc-c"], fakeTx,
    );
    expect(mockFolderRepo.delete).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, fakeTx);
  });

  // 2, 3, 5, 14
  it.each(["VIEWER", "COMMENTER"] as const)(
    "workspace EDITOR is rejected when one document has a %s override; nothing is deleted",
    async (overrideRole) => {
      arrangeDelete({
        documentIds: ["doc-a", "doc-b"],
        overrides: [{ documentId: "doc-b", role: overrideRole }],
      });

      const promise = service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);
      await expect(promise).rejects.toThrow(ForbiddenError);
      await expect(promise).rejects.toThrow(RESTRICTED_MESSAGE);
      expectNothingDeleted();
    },
  );

  it("a document EDITOR override on a workspace EDITOR does not block deletion", async () => {
    arrangeDelete({
      documentIds: ["doc-a"],
      overrides: [{ documentId: "doc-a", role: "EDITOR" }],
    });

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).resolves.toEqual({
      message: "Folder deleted successfully",
    });
  });

  // 4
  it("a restricted document several folder levels deep rejects the whole deletion", async () => {
    const subtree = [FOLDER_ID, "level-1", "level-2", "level-3"];
    arrangeDelete({
      subtree,
      documentIds: ["doc-top", "doc-mid", "doc-deep"],
      overrides: [{ documentId: "doc-deep", role: "VIEWER" }],
    });

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).rejects.toThrow(
      RESTRICTED_MESSAGE,
    );
    // Documents are enumerated across the entire (re-verified) subtree
    expect(mockDocRepo.lockIdsByFolderIdsForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, subtree, fakeTx);
    expectNothingDeleted();
  });

  // 6
  it.each(["OWNER", "ADMIN"] as const)(
    "%s deletes a folder whose documents carry dormant restrictive overrides",
    async (role) => {
      arrangeDelete({
        role,
        documentIds: ["doc-a", "doc-b"],
        overrides: [
          { documentId: "doc-a", role: "VIEWER" },
          { documentId: "doc-b", role: "COMMENTER" },
        ],
      });

      await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).resolves.toEqual({
        message: "Folder deleted successfully",
      });
      // Dormant overrides are not even read for OWNER/ADMIN
      expect(mockDocAccessRepo.findByUserAndDocumentIds).not.toHaveBeenCalled();
      expect(mockCommentRepo.deleteByTargets).toHaveBeenCalledWith(
        CommentTargetType.DOCUMENT, ["doc-a", "doc-b"], fakeTx,
      );
      expect(mockFolderRepo.delete).toHaveBeenCalledOnce();
    },
  );

  // 7
  it("an empty folder is deleted without override lookups or comment cleanup", async () => {
    arrangeDelete({ subtree: [FOLDER_ID], documentIds: [] });

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).resolves.toEqual({
      message: "Folder deleted successfully",
    });
    expect(mockDocAccessRepo.findByUserAndDocumentIds).not.toHaveBeenCalled();
    expect(mockCommentRepo.deleteByTargets).not.toHaveBeenCalled();
    expect(mockFolderRepo.delete).toHaveBeenCalledWith(WORKSPACE_ID, FOLDER_ID, fakeTx);
  });

  // 8
  it("a tree containing only nested folders is deleted", async () => {
    const subtree = [FOLDER_ID, "child-a", "child-b", "grandchild"];
    arrangeDelete({ subtree, documentIds: [] });

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).resolves.toEqual({
      message: "Folder deleted successfully",
    });
    expect(mockFolderRepo.lockFoldersForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, subtree, fakeTx);
    expect(mockDocRepo.lockIdsByFolderIdsForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, subtree, fakeTx);
    expect(mockFolderRepo.delete).toHaveBeenCalledOnce();
  });

  // 9
  it("a workspace VIEWER (even with document EDITOR overrides) is rejected by the folder role check before any transaction", async () => {
    arrangeDelete({
      role: "VIEWER",
      documentIds: ["doc-a"],
      overrides: [{ documentId: "doc-a", role: "EDITOR" }],
    });

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).rejects.toThrow(
      "You do not have permission to modify folders in this workspace",
    );
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    expectNothingDeleted();
  });

  it("an actor demoted to VIEWER before the membership lock is rejected inside the transaction", async () => {
    arrangeDelete({ documentIds: ["doc-a"] });
    mockMemberRepo.findMembership
      .mockReset()
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR")) // pre-transaction check
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "VIEWER")); // re-read under lock

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).rejects.toThrow(
      ForbiddenError,
    );
    expect(mockFolderRepo.lockFoldersForUpdate).not.toHaveBeenCalled();
    expectNothingDeleted();
  });

  // 10
  it("non-member is still rejected with 404 Workspace not found, without a transaction", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).rejects.toThrow(
      "Workspace not found",
    );
    expect(mockPrisma.$transaction).not.toHaveBeenCalled();
  });

  it("an actor removed before the membership lock gets 404 Workspace not found", async () => {
    arrangeDelete({ documentIds: ["doc-a"] });
    mockMemberRepo.lockMembershipForUpdate.mockResolvedValue(null);

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).rejects.toThrow(
      "Workspace not found",
    );
    expect(mockFolderRepo.findSubtreeFolderIds).not.toHaveBeenCalled();
    expectNothingDeleted();
  });

  it("a missing folder still returns 404 Folder not found", async () => {
    arrangeDelete({ subtree: [] });

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).rejects.toThrow(
      "Folder not found",
    );
    expect(mockFolderRepo.lockFoldersForUpdate).not.toHaveBeenCalled();
    expectNothingDeleted();
  });

  it("a root folder deleted concurrently (not among the locked rows) returns 404", async () => {
    arrangeDelete({ subtree: [FOLDER_ID, "child"] });
    mockFolderRepo.lockFoldersForUpdate.mockResolvedValue(["child"]);

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).rejects.toThrow(
      "Folder not found",
    );
    expectNothingDeleted();
  });

  // 11
  it.each([
    { label: "a folder was added", rediscovered: [FOLDER_ID, "child", "new-child"] },
    { label: "a folder was moved out", rediscovered: [FOLDER_ID] },
  ])("returns 409 when the subtree changed between discovery and locking ($label)", async ({ rediscovered }) => {
    arrangeDelete({ subtree: [FOLDER_ID, "child"], rediscovered, documentIds: ["doc-a"] });

    const promise = service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);
    await expect(promise).rejects.toThrow(ConflictError);
    await expect(promise).rejects.toThrow(
      "The folder's contents changed while it was being deleted. Please try again.",
    );
    expect(mockDocRepo.lockIdsByFolderIdsForUpdate).not.toHaveBeenCalled();
    expectNothingDeleted();
  });

  it("re-discovery returning the same folders in a different order is not a conflict", async () => {
    arrangeDelete({ subtree: [FOLDER_ID, "child"], rediscovered: ["child", FOLDER_ID] });

    await expect(service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID)).resolves.toEqual({
      message: "Folder deleted successfully",
    });
  });

  // 12
  it("runs every step in one transaction, in the approved lock order", async () => {
    arrangeDelete({ subtree: [FOLDER_ID, "child"], documentIds: ["doc-a"] });

    await service.deleteFolder(WORKSPACE_ID, ACTOR_USER_ID, FOLDER_ID);

    expect(mockPrisma.$transaction).toHaveBeenCalledOnce();
    expect(mockPrisma.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10000,
      timeout: 10000,
    });

    // Pre-transaction check uses the default client; the re-read uses the transaction.
    expect(mockMemberRepo.findMembership).toHaveBeenNthCalledWith(1, WORKSPACE_ID, ACTOR_USER_ID);
    expect(mockMemberRepo.findMembership).toHaveBeenNthCalledWith(2, WORKSPACE_ID, ACTOR_USER_ID, fakeTx);
    expect(mockFolderRepo.findSubtreeFolderIds.mock.calls.every((call) => call[2] === fakeTx)).toBe(true);

    const order = [
      mockMemberRepo.lockMembershipForUpdate.mock.invocationCallOrder[0]!,
      mockMemberRepo.findMembership.mock.invocationCallOrder[1]!,
      mockFolderRepo.findSubtreeFolderIds.mock.invocationCallOrder[0]!,
      mockFolderRepo.lockFoldersForUpdate.mock.invocationCallOrder[0]!,
      mockFolderRepo.findSubtreeFolderIds.mock.invocationCallOrder[1]!,
      mockDocRepo.lockIdsByFolderIdsForUpdate.mock.invocationCallOrder[0]!,
      mockDocAccessRepo.findByUserAndDocumentIds.mock.invocationCallOrder[0]!,
      mockCommentRepo.deleteByTargets.mock.invocationCallOrder[0]!,
      mockFolderRepo.delete.mock.invocationCallOrder[0]!,
    ];
    expect(order.every((value) => typeof value === "number")).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });
});

// ===========================================================================
// 17. createFolder — concurrent parent deletion (P2003) mapping
// ===========================================================================
describe("createFolder — P2003 mapping when the parent is deleted concurrently", () => {
  const fkError = () =>
    new Prisma.PrismaClientKnownRequestError("Foreign key constraint violated", {
      code: "P2003",
      clientVersion: "7.10.0",
    });

  beforeEach(() => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockFolderRepo.findByNameAndParent.mockResolvedValue(null);
  });

  it("maps P2003 to 404 Parent folder not found when the parent is confirmed missing", async () => {
    mockFolderRepo.findById
      .mockResolvedValueOnce(makeFolder({ id: PARENT_FOLDER_ID })) // pre-check passes
      .mockResolvedValueOnce(null); // re-check after the FK failure
    mockFolderRepo.create.mockRejectedValue(fkError());

    const promise = service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, {
      name: "Child",
      parentFolderId: PARENT_FOLDER_ID,
    });
    await expect(promise).rejects.toThrow(NotFoundError);
    await expect(promise).rejects.toThrow("Parent folder not found");
    expect(mockFolderRepo.findById).toHaveBeenNthCalledWith(2, WORKSPACE_ID, PARENT_FOLDER_ID);
  });

  it("rethrows the original P2003 when the parent still exists", async () => {
    mockFolderRepo.findById.mockResolvedValue(makeFolder({ id: PARENT_FOLDER_ID }));
    const original = fkError();
    mockFolderRepo.create.mockRejectedValue(original);

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Child", parentFolderId: PARENT_FOLDER_ID }),
    ).rejects.toBe(original);
  });

  it("rethrows P2003 for a root-level folder without a folder re-check", async () => {
    const original = fkError();
    mockFolderRepo.create.mockRejectedValue(original);

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Root" }),
    ).rejects.toBe(original);
    expect(mockFolderRepo.findById).not.toHaveBeenCalled();
  });

  it("rethrows unrelated errors unchanged without a folder re-check", async () => {
    mockFolderRepo.findById.mockResolvedValue(makeFolder({ id: PARENT_FOLDER_ID }));
    const original = new Error("connection reset");
    mockFolderRepo.create.mockRejectedValue(original);

    await expect(
      service.createFolder(WORKSPACE_ID, ACTOR_USER_ID, { name: "Child", parentFolderId: PARENT_FOLDER_ID }),
    ).rejects.toBe(original);
    expect(mockFolderRepo.findById).toHaveBeenCalledOnce(); // only the pre-check
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { DocumentAccessService } from "./document-access.service.js";
import { documentAccessRepository } from "./document-access.repository.js";
import { documentRepository } from "../documents/document.repository.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { workspaceRepository } from "../workspace/workspace.repository.js";
import { notificationService } from "../notifications/notification.service.js";
import { notificationSocketEmitter } from "../notifications/notification.socket-emitter.js";
import { InternalNotificationValidationError } from "../notifications/notification.dto.js";
import { NotFoundError, ForbiddenError, BadRequestError, ConflictError } from "../../errors/app.error.js";
import { setDocumentAccessSchema } from "./document-access.validator.js";
import { toDocumentAccessDTO } from "./document-access.dto.js";
import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";

// ---------------------------------------------------------------------------
// Mock all repository and dependency modules
// ---------------------------------------------------------------------------
vi.mock("../../lib/prisma.js", () => {
  const fakeTx = {};
  return {
    prisma: {
      $transaction: vi.fn(async (callback: any) => callback(fakeTx)),
    },
  };
});

vi.mock("./document-access.repository.js", () => ({
  documentAccessRepository: {
    findByDocumentAndUser: vi.fn(),
    findByDocumentId: vi.fn(),
    createAccess: vi.fn(),
    updateAccess: vi.fn(),
    deleteAccess: vi.fn(),
  },
}));

vi.mock("../documents/document.repository.js", () => ({
  documentRepository: {
    findById: vi.fn(),
  },
}));

vi.mock("../memberships/membership.repository.js", () => ({
  membershipRepository: {
    findMembership: vi.fn(),
    findWorkspaceMembers: vi.fn(),
    lockMembershipForUpdate: vi.fn(),
  },
}));

vi.mock("../workspace/workspace.repository.js", () => ({
  workspaceRepository: {
    findById: vi.fn(),
  },
}));

vi.mock("../notifications/notification.service.js", () => ({
  notificationService: {
    createNotification: vi.fn(),
  },
}));

vi.mock("../notifications/notification.socket-emitter.js", () => ({
  notificationSocketEmitter: {
    emitNotificationsCreated: vi.fn(),
  },
}));

// ---------------------------------------------------------------------------
// Typed mock helpers
// ---------------------------------------------------------------------------
const mockDocAccessRepo = vi.mocked(documentAccessRepository);
const mockDocRepo = vi.mocked(documentRepository);
const mockMemberRepo = vi.mocked(membershipRepository);
const mockWorkspaceRepo = vi.mocked(workspaceRepository);
const mockNotifService = vi.mocked(notificationService);
const mockNotificationEmitter = vi.mocked(notificationSocketEmitter);

// ---------------------------------------------------------------------------
// Shared test fixtures
// ---------------------------------------------------------------------------
const WORKSPACE_ID = "ws-001";
const DOCUMENT_ID = "doc-001";
const ACTOR_USER_ID = "user-actor";
const TARGET_USER_ID = "user-target";

const NOW = new Date("2025-01-01T00:00:00Z");

/** Factory: create a membership record with joined user profile. */
function makeMembership(
  userId: string,
  role: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER",
  overrides?: { email?: string; name?: string | null },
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
      email: overrides?.email ?? `${userId}@test.com`,
      name: overrides?.name ?? userId,
    },
  };
}

/** Factory: create a document record. */
function makeDocument(documentId: string = DOCUMENT_ID) {
  return {
    id: documentId,
    workspaceId: WORKSPACE_ID,
    name: "Test Doc",
    type: "DOCUMENT" as const,
    folderId: null,
    createdById: ACTOR_USER_ID,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

/** Factory: create a DocumentAccess override record. */
function makeOverride(
  documentId: string,
  userId: string,
  role: "VIEWER" | "COMMENTER" | "EDITOR",
  sharedById: string | null = null,
  lastModifiedById: string | null = null,
) {
  return {
    id: `access-${documentId}-${userId}`,
    documentId,
    userId,
    role,
    sharedById,
    lastModifiedById,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

// ---------------------------------------------------------------------------
// Service instance under test
// ---------------------------------------------------------------------------
const service = new DocumentAccessService();

beforeEach(() => {
  vi.resetAllMocks();
  mockWorkspaceRepo.findById.mockResolvedValue({ id: WORKSPACE_ID, name: "Test Workspace" } as any);
  mockNotifService.createNotification.mockResolvedValue(null as any);
  // AUTHZ-02: setDocumentAccess locks the target membership row before reading it.
  // Default: the row exists; individual tests override this to simulate a missing row.
  mockMemberRepo.lockMembershipForUpdate.mockResolvedValue({ id: "membership-lock" });
});

// ===========================================================================
// 1. Non-member → 404 "Workspace not found"
// ===========================================================================
describe("Non-member authorization", () => {
  it("getDocumentAccess rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow(NotFoundError);

    await expect(
      service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow("Workspace not found");
  });

  it("setDocumentAccess rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" }),
    ).rejects.toThrow(NotFoundError);
  });

  it("removeDocumentAccess rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
    ).rejects.toThrow(NotFoundError);
  });

  it("resolveDocumentAccess rejects non-member with 404 Workspace not found", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID),
    ).rejects.toThrow(NotFoundError);
  });
});

// ===========================================================================
// 2. Only OWNER/ADMIN can manage document access
// ===========================================================================
describe("OWNER/ADMIN authorization for management operations", () => {
  it.each(["OWNER", "ADMIN"] as const)(
    "allows %s to call getDocumentAccess",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockDocRepo.findById.mockResolvedValue(makeDocument());
      mockMemberRepo.findWorkspaceMembers.mockResolvedValue([makeMembership(ACTOR_USER_ID, role)]);
      mockDocAccessRepo.findByDocumentId.mockResolvedValue([]);

      const result = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);
      expect(result).toHaveLength(1);
    },
  );

  it.each(["OWNER", "ADMIN"] as const)(
    "allows %s to call setDocumentAccess",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, role));
      mockDocRepo.findById.mockResolvedValue(makeDocument());
      mockMemberRepo.findMembership.mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "EDITOR"));
      const upsertResult = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR");
      mockDocAccessRepo.createAccess.mockResolvedValue(upsertResult);

      const result = await service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
      );
      expect(result.role).toBe("EDITOR");
    },
  );

  it.each(["OWNER", "ADMIN"] as const)(
    "allows %s to call removeDocumentAccess",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockDocRepo.findById.mockResolvedValue(makeDocument());
      mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any);
      mockDocAccessRepo.deleteAccess.mockResolvedValue(makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any);

      const result = await service.removeDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID,
      );
      expect(result.message).toBe("Document access override removed successfully");
    },
  );
});

// ===========================================================================
// 3. EDITOR/VIEWER cannot manage access
// ===========================================================================
describe("EDITOR/VIEWER cannot manage document access", () => {
  // API-06: viewing the access list follows effective canShare, so a workspace EDITOR may now
  // view it (see the API-06 block below). A workspace VIEWER without an override still cannot.
  it("VIEWER is forbidden from getDocumentAccess", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);

    await expect(
      service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow(ForbiddenError);
  });

  it.each(["EDITOR", "VIEWER"] as const)(
    "%s is forbidden from setDocumentAccess when requesting EDITOR role",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockDocRepo.findById.mockResolvedValue(makeDocument());
      mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);

      await expect(
        service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" }),
      ).rejects.toThrow(ForbiddenError);
    },
  );

  it.each(["EDITOR", "VIEWER"] as const)(
    "%s is forbidden from removeDocumentAccess",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));

      await expect(
        service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
      ).rejects.toThrow(ForbiddenError);
    },
  );
});

// ===========================================================================
// 4. Document must belong to the workspace
// ===========================================================================
describe("Document-workspace boundary enforcement", () => {
  it("getDocumentAccess throws 404 when document does not belong to workspace", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.findById.mockResolvedValue(null); // document not found in workspace

    await expect(
      service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow(NotFoundError);

    await expect(
      service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow("Document not found");
  });

  it("setDocumentAccess throws 404 when document does not belong to workspace", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
    mockDocRepo.findById.mockResolvedValue(null);

    await expect(
      service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" }),
    ).rejects.toThrow("Document not found");
  });

  it("removeDocumentAccess throws 404 when document does not belong to workspace", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.findById.mockResolvedValue(null);

    await expect(
      service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
    ).rejects.toThrow("Document not found");
  });

  it("resolveDocumentAccess throws 404 when document does not belong to workspace", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(null);

    await expect(
      service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID),
    ).rejects.toThrow("Document not found");
  });
});

// ===========================================================================
// 5. Target user must be a workspace member when setting access
// ===========================================================================
describe("Target membership enforcement on setDocumentAccess", () => {
  it("throws 404 when target user is not a member of the workspace", async () => {
    // Actor is OWNER
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER")) // actor check
      .mockResolvedValueOnce(null); // target check → not found
    mockDocRepo.findById.mockResolvedValue(makeDocument());

    await expect(
      service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" }),
    ).rejects.toThrow(NotFoundError);

    // Re-queue mocks for the second invocation (actor + target = 2 findMembership calls)
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(null);
    mockDocRepo.findById.mockResolvedValue(makeDocument());

    await expect(
      service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" }),
    ).rejects.toThrow("Member not found in this workspace");
  });
});

// ===========================================================================
// 6. Cannot set overrides for OWNER/ADMIN
// ===========================================================================
describe("OWNER/ADMIN override prohibition", () => {
  it.each(["OWNER", "ADMIN"] as const)(
    "throws BadRequestError when setting override on a %s target",
    async (targetRole) => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER")) // actor
        .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, targetRole)); // target
      mockDocRepo.findById.mockResolvedValue(makeDocument());

      await expect(
        service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" }),
      ).rejects.toThrow(BadRequestError);

      // Reset mocks for the second assertion
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
        .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, targetRole));
      mockDocRepo.findById.mockResolvedValue(makeDocument());

      await expect(
        service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" }),
      ).rejects.toThrow("Cannot set document access overrides for workspace owners or admins");
    },
  );
});

// ===========================================================================
// 7. Create document-access override
// ===========================================================================
describe("Create document-access override", () => {
  it("creates a new EDITOR override for an EDITOR member", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());

    const upsertResult = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR");
    mockDocAccessRepo.createAccess.mockResolvedValue(upsertResult);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
    );

    expect(result).toEqual({
      id: upsertResult.id,
      documentId: DOCUMENT_ID,
      userId: TARGET_USER_ID,
      role: "EDITOR",
      sharedById: null,
      lastModifiedById: null,
      createdAt: NOW,
      updatedAt: NOW,
    });

    expect(mockDocAccessRepo.createAccess).toHaveBeenCalledWith(
      DOCUMENT_ID,
      TARGET_USER_ID,
      "EDITOR",
      ACTOR_USER_ID,
      expect.anything(),
    );
  });

  it("creates a COMMENTER override", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "ADMIN"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());

    const upsertResult = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER");
    mockDocAccessRepo.createAccess.mockResolvedValue(upsertResult);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    expect(result.role).toBe("COMMENTER");
  });

  it("creates a VIEWER override (downgrade from workspace EDITOR)", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());

    const upsertResult = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER");
    mockDocAccessRepo.createAccess.mockResolvedValue(upsertResult);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
    );

    expect(result.role).toBe("VIEWER");
  });
});

// ===========================================================================
// 8. Update existing document-access override
// ===========================================================================
describe("Update existing document-access override", () => {
  it("updates an existing VIEWER override to EDITOR via updateAccess", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any);

    const updatedOverride = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR");
    mockDocAccessRepo.updateAccess.mockResolvedValue(updatedOverride);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
    );

    expect(result.role).toBe("EDITOR");
    expect(mockDocAccessRepo.updateAccess).toHaveBeenCalledOnce();
  });
});

// ===========================================================================
// 9. Remove an existing override
// ===========================================================================
describe("Remove document-access override", () => {
  it("removes an existing override and returns success message", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any);
    mockDocAccessRepo.deleteAccess.mockResolvedValue(makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any);

    const result = await service.removeDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID,
    );

    expect(result).toEqual({ message: "Document access override removed successfully" });
    expect(mockDocAccessRepo.deleteAccess).toHaveBeenCalledWith(DOCUMENT_ID, TARGET_USER_ID, "VIEWER", expect.anything());
  });
});

// ===========================================================================
// 10. Removing a nonexistent override → correct 404
// ===========================================================================
describe("Remove nonexistent override", () => {
  it("throws 404 with correct message when no override exists", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);

    await expect(
      service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
    ).rejects.toThrow(NotFoundError);

    // Reset for message assertion
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);

    await expect(
      service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
    ).rejects.toThrow("Document access override not found");
  });
});

// ===========================================================================
// 11. Removing an override for a user who has left the workspace
// ===========================================================================
describe("Remove override for departed member", () => {
  it("allows removal even if target user is no longer a workspace member", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(null); // former member
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(makeOverride(DOCUMENT_ID, "user-departed", "VIEWER") as any);
    mockDocAccessRepo.deleteAccess.mockResolvedValue(makeOverride(DOCUMENT_ID, "user-departed", "VIEWER") as any);

    const result = await service.removeDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, "user-departed",
    );

    expect(result.message).toBe("Document access override removed successfully");
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// 12. List all workspace members with their effective document access
// ===========================================================================
describe("getDocumentAccess — list all members with effective access", () => {
  it("returns correct access for a mixed workspace", async () => {
    const owner = makeMembership("user-owner", "OWNER");
    const admin = makeMembership("user-admin", "ADMIN");
    const editor = makeMembership("user-editor", "EDITOR");
    const viewer = makeMembership("user-viewer", "VIEWER");
    const overriddenViewer = makeMembership("user-ov-viewer", "VIEWER");

    // Actor is OWNER
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockMemberRepo.findWorkspaceMembers.mockResolvedValue([
      owner, admin, editor, viewer, overriddenViewer,
    ]);
    mockDocAccessRepo.findByDocumentId.mockResolvedValue([
      makeOverride(DOCUMENT_ID, "user-ov-viewer", "EDITOR"),
    ]);

    const result = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    expect(result).toHaveLength(5);

    // OWNER → ADMINISTRATOR, accessSource WORKSPACE
    const ownerAccess = result.find((r) => r.userId === "user-owner")!;
    expect(ownerAccess.workspaceRole).toBe("OWNER");
    expect(ownerAccess.effectiveAccess).toBe("ADMINISTRATOR");
    expect(ownerAccess.accessSource).toBe("WORKSPACE");
    expect(ownerAccess.documentRole).toBeNull();

    // ADMIN → ADMINISTRATOR, accessSource WORKSPACE
    const adminAccess = result.find((r) => r.userId === "user-admin")!;
    expect(adminAccess.workspaceRole).toBe("ADMIN");
    expect(adminAccess.effectiveAccess).toBe("ADMINISTRATOR");
    expect(adminAccess.accessSource).toBe("WORKSPACE");
    expect(adminAccess.documentRole).toBeNull();

    // EDITOR → inherited EDITOR
    const editorAccess = result.find((r) => r.userId === "user-editor")!;
    expect(editorAccess.workspaceRole).toBe("EDITOR");
    expect(editorAccess.effectiveAccess).toBe("EDITOR");
    expect(editorAccess.accessSource).toBe("WORKSPACE");
    expect(editorAccess.documentRole).toBeNull();

    // VIEWER → inherited VIEWER
    const viewerAccess = result.find((r) => r.userId === "user-viewer")!;
    expect(viewerAccess.workspaceRole).toBe("VIEWER");
    expect(viewerAccess.effectiveAccess).toBe("VIEWER");
    expect(viewerAccess.accessSource).toBe("WORKSPACE");
    expect(viewerAccess.documentRole).toBeNull();

    // Overridden VIEWER → EDITOR via document override
    const overriddenAccess = result.find((r) => r.userId === "user-ov-viewer")!;
    expect(overriddenAccess.workspaceRole).toBe("VIEWER");
    expect(overriddenAccess.effectiveAccess).toBe("EDITOR");
    expect(overriddenAccess.accessSource).toBe("DOCUMENT");
    expect(overriddenAccess.documentRole).toBe("EDITOR");
  });
});

// ===========================================================================
// 13. Workspace role inheritance (resolveDocumentAccess)
// ===========================================================================
describe("resolveDocumentAccess — workspace role inheritance", () => {
  it("EDITOR inherits full edit capabilities when no override exists", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.workspaceRole).toBe("EDITOR");
    expect(resolved.documentRole).toBeNull();
    expect(resolved.effectiveAccess).toBe("EDITOR");
    expect(resolved.accessSource).toBe("WORKSPACE");
    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(true);
    expect(resolved.canEdit).toBe(true);
    expect(resolved.canManageAccess).toBe(false);
    expect(resolved.isOverridden).toBe(false);
  });

  it("VIEWER inherits read-only capabilities when no override exists", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.workspaceRole).toBe("VIEWER");
    expect(resolved.documentRole).toBeNull();
    expect(resolved.effectiveAccess).toBe("VIEWER");
    expect(resolved.accessSource).toBe("WORKSPACE");
    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(false);
    expect(resolved.canEdit).toBe(false);
    expect(resolved.canManageAccess).toBe(false);
    expect(resolved.isOverridden).toBe(false);
  });
});

// ===========================================================================
// 14. Explicit document override takes precedence
// ===========================================================================
describe("resolveDocumentAccess — explicit override precedence", () => {
  it("VIEWER with EDITOR override resolves to EDITOR via DOCUMENT source", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "EDITOR"),
    );

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.workspaceRole).toBe("VIEWER");
    expect(resolved.documentRole).toBe("EDITOR");
    expect(resolved.effectiveAccess).toBe("EDITOR");
    expect(resolved.accessSource).toBe("DOCUMENT");
    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(true);
    expect(resolved.canEdit).toBe(true);
    expect(resolved.canManageAccess).toBe(false);
    expect(resolved.isOverridden).toBe(true);
  });

  it("EDITOR with VIEWER override resolves to VIEWER (downgrade)", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "VIEWER"),
    );

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.workspaceRole).toBe("EDITOR");
    expect(resolved.documentRole).toBe("VIEWER");
    expect(resolved.effectiveAccess).toBe("VIEWER");
    expect(resolved.accessSource).toBe("DOCUMENT");
    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(false);
    expect(resolved.canEdit).toBe(false);
    expect(resolved.canManageAccess).toBe(false);
    expect(resolved.isOverridden).toBe(true);
  });

  it("VIEWER with COMMENTER override resolves to COMMENTER", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "COMMENTER"),
    );

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.workspaceRole).toBe("VIEWER");
    expect(resolved.documentRole).toBe("COMMENTER");
    expect(resolved.effectiveAccess).toBe("COMMENTER");
    expect(resolved.accessSource).toBe("DOCUMENT");
    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(true);
    expect(resolved.canEdit).toBe(false);
    expect(resolved.canManageAccess).toBe(false);
    expect(resolved.isOverridden).toBe(true);
  });
});

// ===========================================================================
// 15. OWNER/ADMIN effective access → ADMINISTRATOR
// ===========================================================================
describe("resolveDocumentAccess — OWNER/ADMIN → ADMINISTRATOR", () => {
  it.each(["OWNER", "ADMIN"] as const)(
    "%s resolves to ADMINISTRATOR with full capabilities",
    async (role) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, role));
      mockDocRepo.findById.mockResolvedValue(makeDocument());

      const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

      expect(resolved.workspaceRole).toBe(role);
      expect(resolved.documentRole).toBeNull();
      expect(resolved.effectiveAccess).toBe("ADMINISTRATOR");
      expect(resolved.accessSource).toBe("WORKSPACE");
      expect(resolved.canRead).toBe(true);
      expect(resolved.canComment).toBe(true);
      expect(resolved.canEdit).toBe(true);
      expect(resolved.canManageAccess).toBe(true);
      expect(resolved.isOverridden).toBe(false);
    },
  );

  it("OWNER/ADMIN resolveDocumentAccess does NOT query DocumentAccess table", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());

    await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    // DocumentAccess repo should never be called for sovereign roles
    expect(mockDocAccessRepo.findByDocumentAndUser).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// 16. Dormant override behavior for OWNER/ADMIN
// ===========================================================================
describe("Dormant override behavior", () => {
  it("OWNER with an existing override in DB still resolves to ADMINISTRATOR (override is dormant)", async () => {
    // getDocumentAccess: OWNER who has an override record in DB
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockMemberRepo.findWorkspaceMembers.mockResolvedValue([
      makeMembership(ACTOR_USER_ID, "OWNER"),
    ]);
    // Override exists in DB but should be ignored for OWNER
    mockDocAccessRepo.findByDocumentId.mockResolvedValue([
      makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "VIEWER"),
    ]);

    const result = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    const ownerAccess = result.find((r) => r.userId === ACTOR_USER_ID)!;
    expect(ownerAccess.effectiveAccess).toBe("ADMINISTRATOR");
    expect(ownerAccess.accessSource).toBe("WORKSPACE");
    expect(ownerAccess.documentRole).toBeNull();
  });

  it("ADMIN with an existing override in DB still resolves to ADMINISTRATOR (override is dormant)", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "ADMIN"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockMemberRepo.findWorkspaceMembers.mockResolvedValue([
      makeMembership(ACTOR_USER_ID, "ADMIN"),
    ]);
    mockDocAccessRepo.findByDocumentId.mockResolvedValue([
      makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "EDITOR"),
    ]);

    const result = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    const adminAccess = result.find((r) => r.userId === ACTOR_USER_ID)!;
    expect(adminAccess.effectiveAccess).toBe("ADMINISTRATOR");
    expect(adminAccess.accessSource).toBe("WORKSPACE");
    expect(adminAccess.documentRole).toBeNull();
  });

  it("Demoted user (formerly ADMIN → now EDITOR) reactivates their dormant VIEWER override", async () => {
    // After demotion, the user is EDITOR, but has a VIEWER override from when they were ADMIN
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "VIEWER"),
    );

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    // The override is no longer dormant — it takes effect
    expect(resolved.workspaceRole).toBe("EDITOR");
    expect(resolved.documentRole).toBe("VIEWER");
    expect(resolved.effectiveAccess).toBe("VIEWER");
    expect(resolved.accessSource).toBe("DOCUMENT");
    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(false);
    expect(resolved.canEdit).toBe(false);
    expect(resolved.isOverridden).toBe(true);
  });

  it("Demoted user (formerly OWNER → now VIEWER) reactivates their dormant EDITOR override", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "EDITOR"),
    );

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.workspaceRole).toBe("VIEWER");
    expect(resolved.documentRole).toBe("EDITOR");
    expect(resolved.effectiveAccess).toBe("EDITOR");
    expect(resolved.accessSource).toBe("DOCUMENT");
    expect(resolved.canEdit).toBe(true);
    expect(resolved.isOverridden).toBe(true);
  });
});

// ===========================================================================
// 17. Capability flags correctness
// ===========================================================================
describe("Capability flag correctness", () => {
  it("VIEWER override → canRead only", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "VIEWER"),
    );

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(false);
    expect(resolved.canEdit).toBe(false);
    expect(resolved.canManageAccess).toBe(false);
    expect(resolved.canShare).toBe(false);
  });

  it("COMMENTER override → canRead + canComment", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "COMMENTER"),
    );

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(true);
    expect(resolved.canEdit).toBe(false);
    expect(resolved.canManageAccess).toBe(false);
    expect(resolved.canShare).toBe(false);
  });

  it("EDITOR override → canRead + canComment + canEdit", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "EDITOR"),
    );

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(true);
    expect(resolved.canEdit).toBe(true);
    expect(resolved.canManageAccess).toBe(false);
    expect(resolved.canShare).toBe(true);
  });

  it("ADMINISTRATOR (OWNER) → all capabilities including canManageAccess", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(true);
    expect(resolved.canEdit).toBe(true);
    expect(resolved.canManageAccess).toBe(true);
    expect(resolved.canShare).toBe(true);
  });

  it("Inherited EDITOR workspace role → canRead + canComment + canEdit, no canManageAccess", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(true);
    expect(resolved.canEdit).toBe(true);
    expect(resolved.canManageAccess).toBe(false);
    expect(resolved.canShare).toBe(true);
  });

  it("Inherited VIEWER workspace role → canRead only", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);

    const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

    expect(resolved.canRead).toBe(true);
    expect(resolved.canComment).toBe(false);
    expect(resolved.canEdit).toBe(false);
    expect(resolved.canManageAccess).toBe(false);
    expect(resolved.canShare).toBe(false);
  });
});

// ===========================================================================
// 17b. AUTHZ-01: full effective-capability matrix incl. metadata capabilities
// ===========================================================================
describe("resolveDocumentAccess — metadata capability matrix (AUTHZ-01)", () => {
  type Caps = {
    canRead: boolean;
    canComment: boolean;
    canEdit: boolean;
    canShare: boolean;
    canManageAccess: boolean;
    canRename: boolean;
    canMove: boolean;
    canDelete: boolean;
  };
  const ALL: Caps = {
    canRead: true, canComment: true, canEdit: true, canShare: true,
    canManageAccess: true, canRename: true, canMove: true, canDelete: true,
  };
  const EDITOR_CAPS: Caps = { ...ALL, canManageAccess: false };
  const READ_ONLY: Caps = {
    canRead: true, canComment: false, canEdit: false, canShare: false,
    canManageAccess: false, canRename: false, canMove: false, canDelete: false,
  };
  const COMMENT_ONLY: Caps = { ...READ_ONLY, canComment: true };
  // Document EDITOR grant on a workspace VIEWER: may edit and rename, not move or delete
  const VIEWER_WITH_EDITOR_GRANT: Caps = { ...EDITOR_CAPS, canMove: false, canDelete: false };

  it.each([
    ["OWNER", null, ALL],
    ["ADMIN", null, ALL],
    ["OWNER", "VIEWER", ALL], // dormant override
    ["ADMIN", "VIEWER", ALL], // dormant override
    ["EDITOR", null, EDITOR_CAPS],
    ["EDITOR", "EDITOR", EDITOR_CAPS],
    ["EDITOR", "VIEWER", READ_ONLY],
    ["EDITOR", "COMMENTER", COMMENT_ONLY],
    ["VIEWER", null, READ_ONLY],
    ["VIEWER", "VIEWER", READ_ONLY],
    ["VIEWER", "COMMENTER", COMMENT_ONLY],
    ["VIEWER", "EDITOR", VIEWER_WITH_EDITOR_GRANT],
  ] as const)(
    "workspace %s with document override %s → expected capabilities",
    async (workspaceRole, overrideRole, expected) => {
      mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, workspaceRole));
      mockDocRepo.findById.mockResolvedValue(makeDocument());
      mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
        overrideRole ? makeOverride(DOCUMENT_ID, ACTOR_USER_ID, overrideRole) : null,
      );

      const resolved = await service.resolveDocumentAccess(WORKSPACE_ID, DOCUMENT_ID, ACTOR_USER_ID);

      const actual: Caps = {
        canRead: resolved.canRead,
        canComment: resolved.canComment,
        canEdit: resolved.canEdit,
        canShare: resolved.canShare,
        canManageAccess: resolved.canManageAccess,
        canRename: resolved.canRename,
        canMove: resolved.canMove,
        canDelete: resolved.canDelete,
      };
      expect(actual).toEqual(expected);
    },
  );
});

// ===========================================================================
// 18. DTO mapping correctness
// ===========================================================================
describe("DTO mapping", () => {
  it("setDocumentAccess returns a properly shaped DocumentAccessDTO", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());

    const upsertResult = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER");
    mockDocAccessRepo.createAccess.mockResolvedValue(upsertResult);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    // Verify all DTO fields are present and correctly typed
    expect(result).toHaveProperty("id");
    expect(result).toHaveProperty("documentId", DOCUMENT_ID);
    expect(result).toHaveProperty("userId", TARGET_USER_ID);
    expect(result).toHaveProperty("role", "COMMENTER");
    expect(result).toHaveProperty("lastModifiedById", null);
    expect(result).toHaveProperty("createdAt");
    expect(result).toHaveProperty("updatedAt");
    expect(result.createdAt).toBeInstanceOf(Date);
    expect(result.updatedAt).toBeInstanceOf(Date);
  });

  it("getDocumentAccess returns properly shaped DocumentMemberAccessDTOs", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockMemberRepo.findWorkspaceMembers.mockResolvedValue([
      makeMembership("user-1", "EDITOR", { email: "editor@test.com", name: "Editor" }),
    ]);
    mockDocAccessRepo.findByDocumentId.mockResolvedValue([]);

    const result = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    expect(result).toHaveLength(1);
    const dto = result[0];
    expect(dto).toHaveProperty("userId", "user-1");
    expect(dto).toHaveProperty("email", "editor@test.com");
    expect(dto).toHaveProperty("name", "Editor");
    expect(dto).toHaveProperty("workspaceRole", "EDITOR");
    expect(dto).toHaveProperty("documentRole", null);
    expect(dto).toHaveProperty("effectiveAccess", "EDITOR");
    expect(dto).toHaveProperty("accessSource", "WORKSPACE");
  });
});

// ===========================================================================
// 19. Phase 5.8: Transactional Coordination & Notification Emission
// ===========================================================================
describe("Phase 5.8: Transactional coordination & notification emission", () => {
  it("emits DOCUMENT_ACCESS_OVERRIDE_CREATED with tx when creating override", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
    mockWorkspaceRepo.findById.mockResolvedValue({ id: WORKSPACE_ID, name: "Acme Workspace" } as any);

    const override = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR");
    mockDocAccessRepo.createAccess.mockResolvedValue(override);

    await service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, {
      role: "EDITOR",
    });

    expect(mockNotifService.createNotification).toHaveBeenCalledWith(
      expect.anything(),
      {
        eventType: "DOCUMENT_ACCESS_OVERRIDE_CREATED",
        recipientId: TARGET_USER_ID,
        actorId: ACTOR_USER_ID,
        workspaceId: WORKSPACE_ID,
        documentId: DOCUMENT_ID,
        data: {
          documentTitle: "Test Doc",
          workspaceName: "Acme Workspace",
          role: "EDITOR",
        },
      },
    );
  });

  it("emits DOCUMENT_ACCESS_OVERRIDE_CHANGED with tx and previousRole when updating override", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockWorkspaceRepo.findById.mockResolvedValue({ id: WORKSPACE_ID, name: "Acme Workspace" } as any);

    const override = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR");
    mockDocAccessRepo.updateAccess.mockResolvedValue(override);

    await service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, {
      role: "EDITOR",
    });

    expect(mockNotifService.createNotification).toHaveBeenCalledWith(
      expect.anything(),
      {
        eventType: "DOCUMENT_ACCESS_OVERRIDE_CHANGED",
        recipientId: TARGET_USER_ID,
        actorId: ACTOR_USER_ID,
        workspaceId: WORKSPACE_ID,
        documentId: DOCUMENT_ID,
        data: {
          documentTitle: "Test Doc",
          workspaceName: "Acme Workspace",
          role: "EDITOR",
          previousRole: "VIEWER",
        },
      },
    );
  });

  it("is a no-op when setting the exact same override role (no write, no notification)", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR") as any,
    );

    const result = await service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, {
      role: "EDITOR",
    });

    expect(result.role).toBe("EDITOR");
    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });

  it("emits DOCUMENT_ACCESS_OVERRIDE_REMOVED with tx and previous/resulting roles", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockDocAccessRepo.deleteAccess.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockWorkspaceRepo.findById.mockResolvedValue({ id: WORKSPACE_ID, name: "Acme Workspace" } as any);

    await service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID);

    expect(mockNotifService.createNotification).toHaveBeenCalledWith(
      expect.anything(),
      {
        eventType: "DOCUMENT_ACCESS_OVERRIDE_REMOVED",
        recipientId: TARGET_USER_ID,
        actorId: ACTOR_USER_ID,
        workspaceId: WORKSPACE_ID,
        documentId: DOCUMENT_ID,
        data: {
          documentTitle: "Test Doc",
          workspaceName: "Acme Workspace",
          previousOverrideRole: "VIEWER",
          resultingInheritedRole: "EDITOR",
        },
      },
    );
  });

  it("rolls back transaction if notification creation fails during setDocumentAccess", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
    mockWorkspaceRepo.findById.mockResolvedValue({ id: WORKSPACE_ID, name: "Acme Workspace" } as any);
    mockDocAccessRepo.createAccess.mockResolvedValue(makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR"));

    mockNotifService.createNotification.mockRejectedValueOnce(new Error("Notification DB write failure"));

    await expect(
      service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, {
        role: "EDITOR",
      }),
    ).rejects.toThrow("Notification DB write failure");
  });

  it("throws ConflictError and creates NO notification if updateAccess fails concurrency check", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockDocAccessRepo.updateAccess.mockRejectedValueOnce(
      new ConflictError("Document access override update failed: The override was modified or removed concurrently."),
    );

    await expect(
      service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, {
        role: "EDITOR",
      }),
    ).rejects.toThrow(ConflictError);

    expect(mockDocAccessRepo.updateAccess).toHaveBeenCalledWith(
      DOCUMENT_ID,
      TARGET_USER_ID,
      "EDITOR",
      "VIEWER",
      ACTOR_USER_ID,
      expect.anything(),
    );
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });

  it("throws ConflictError and creates NO notification if deleteAccess fails concurrency check", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockDocAccessRepo.deleteAccess.mockRejectedValueOnce(
      new ConflictError("Document access override deletion failed: The override was modified or removed concurrently."),
    );

    await expect(
      service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
    ).rejects.toThrow(ConflictError);

    expect(mockDocAccessRepo.deleteAccess).toHaveBeenCalledWith(
      DOCUMENT_ID,
      TARGET_USER_ID,
      "VIEWER",
      expect.anything(),
    );
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });

  it("throws NotFoundError and suppresses notification if workspace is missing during setDocumentAccess", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
    mockWorkspaceRepo.findById.mockResolvedValueOnce(null);

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID,
        ACTOR_USER_ID,
        DOCUMENT_ID,
        TARGET_USER_ID,
        { role: "EDITOR" },
      ),
    ).rejects.toThrow(NotFoundError);

    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });

  it("throws NotFoundError and suppresses notification if workspace is missing during removeDocumentAccess", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockDocAccessRepo.deleteAccess.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockWorkspaceRepo.findById.mockResolvedValueOnce(null);

    await expect(
      service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
    ).rejects.toThrow(NotFoundError);

    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });
});




// ===========================================================================
// 20. Additional transaction and guard regression tests
// ===========================================================================
describe("Additional transaction and guard regression tests", () => {
  it("uses the same transaction client for access creation and notification", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
    mockDocAccessRepo.createAccess.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR") as any,
    );

    await service.setDocumentAccess(
      WORKSPACE_ID,
      ACTOR_USER_ID,
      DOCUMENT_ID,
      TARGET_USER_ID,
      { role: "EDITOR" },
    );

    const tx = mockDocAccessRepo.createAccess.mock.calls[0]?.[4];
    expect(tx).toBeDefined();
    expect(mockMemberRepo.findMembership.mock.calls.every((call) => call[2] === tx)).toBe(true);
    expect(mockDocRepo.findById.mock.calls[0]?.[2]).toBe(tx);
    expect(mockNotifService.createNotification.mock.calls[0]?.[0]).toBe(tx);
  });

  it("does not query the document or target member when the actor cannot manage access (removeDocumentAccess)", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));

    await expect(
      service.removeDocumentAccess(
        WORKSPACE_ID,
        ACTOR_USER_ID,
        DOCUMENT_ID,
        TARGET_USER_ID,
      ),
    ).rejects.toThrow(ForbiddenError);

    expect(mockDocRepo.findById).not.toHaveBeenCalled();
    expect(mockMemberRepo.findMembership).toHaveBeenCalledOnce();
    expect(mockDocAccessRepo.findByDocumentAndUser).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.deleteAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });

  it("does not load members or overrides when the document is outside the workspace", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.findById.mockResolvedValue(null);

    await expect(
      service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow("Document not found");

    expect(mockMemberRepo.findWorkspaceMembers).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.findByDocumentId).not.toHaveBeenCalled();
  });

  it("returns 404 and sends no notification if the guarded delete finds the override already gone", async () => {
    mockMemberRepo.findMembership.mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockDocAccessRepo.deleteAccess.mockResolvedValue(null);

    await expect(
      service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
    ).rejects.toThrow("Document access override not found");

    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });

  it("propagates notification failure when removing an override", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockDocAccessRepo.deleteAccess.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockNotifService.createNotification.mockRejectedValueOnce(
      new Error("Notification DB write failure"),
    );

    await expect(
      service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
    ).rejects.toThrow("Notification DB write failure");

    const tx = mockDocAccessRepo.deleteAccess.mock.calls[0]?.[3];
    expect(tx).toBeDefined();
    expect(mockNotifService.createNotification.mock.calls[0]?.[0]).toBe(tx);
  });
});

// ===========================================================================
// Phase 2: Sharing Authorization Policy & Sharer Recording
// ===========================================================================
describe("Phase 2: Sharing Authorization Policy & Sharer Recording", () => {
  it.each(["VIEWER", "COMMENTER", "EDITOR"] as const)(
    "OWNER can grant %s permission",
    async (roleToGrant) => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
        .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
      mockDocRepo.findById.mockResolvedValue(makeDocument());
      mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
      const createdRecord = makeOverride(DOCUMENT_ID, TARGET_USER_ID, roleToGrant, ACTOR_USER_ID);
      mockDocAccessRepo.createAccess.mockResolvedValue(createdRecord);

      const result = await service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: roleToGrant },
      );

      expect(result.role).toBe(roleToGrant);
      expect(result.sharedById).toBe(ACTOR_USER_ID);
      expect(mockDocAccessRepo.createAccess).toHaveBeenCalledWith(
        DOCUMENT_ID, TARGET_USER_ID, roleToGrant, ACTOR_USER_ID, expect.anything(),
      );
    },
  );

  it.each(["VIEWER", "COMMENTER", "EDITOR"] as const)(
    "ADMIN can grant %s permission",
    async (roleToGrant) => {
      mockMemberRepo.findMembership
        .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "ADMIN"))
        .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
      mockDocRepo.findById.mockResolvedValue(makeDocument());
      mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
      const createdRecord = makeOverride(DOCUMENT_ID, TARGET_USER_ID, roleToGrant, ACTOR_USER_ID);
      mockDocAccessRepo.createAccess.mockResolvedValue(createdRecord);

      const result = await service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: roleToGrant },
      );

      expect(result.role).toBe(roleToGrant);
      expect(result.sharedById).toBe(ACTOR_USER_ID);
      expect(mockDocAccessRepo.createAccess).toHaveBeenCalledWith(
        DOCUMENT_ID, TARGET_USER_ID, roleToGrant, ACTOR_USER_ID, expect.anything(),
      );
    },
  );

  // AUTHZ-02: granting VIEWER to a workspace VIEWER does not increase their permission
  // (equal rank), so a non-admin sharer is now rejected. Previously this succeeded.
  it("authorized Document EDITOR cannot grant VIEWER to a workspace VIEWER (equal rank, AUTHZ-02)", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(null) // target has no override
      .mockResolvedValueOnce(null); // actor has no override, inherits workspace EDITOR

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
      ),
    ).rejects.toThrow("Document editors can only grant access that increases a member's permission");

    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });

  it("authorized Document EDITOR can grant COMMENTER", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(null) // target has no override
      .mockResolvedValueOnce(null); // actor has no override, inherits workspace EDITOR
    const createdRecord = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID);
    mockDocAccessRepo.createAccess.mockResolvedValue(createdRecord);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    expect(result.role).toBe("COMMENTER");
    expect(result.sharedById).toBe(ACTOR_USER_ID);
    expect(mockDocAccessRepo.createAccess).toHaveBeenCalledWith(
      DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID, expect.anything(),
    );
  });

  it("authorized Document EDITOR (via document override) can grant COMMENTER to a workspace VIEWER", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "VIEWER")) // workspace VIEWER
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(null) // target has no override
      .mockResolvedValueOnce(makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "EDITOR")); // actor has document EDITOR override
    const createdRecord = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID);
    mockDocAccessRepo.createAccess.mockResolvedValue(createdRecord);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    expect(result.role).toBe("COMMENTER");
    expect(result.sharedById).toBe(ACTOR_USER_ID);
  });

  it("authorized Document EDITOR (via document override) cannot grant VIEWER to a workspace VIEWER (AUTHZ-02)", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "VIEWER")) // workspace VIEWER
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(null) // target has no override
      .mockResolvedValueOnce(makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "EDITOR")); // actor has document EDITOR override

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
      ),
    ).rejects.toThrow("Document editors can only grant access that increases a member's permission");

    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
  });

  it("Document EDITOR cannot grant EDITOR permission", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(null) // target has no override
      .mockResolvedValueOnce(null); // actor has no override, inherits workspace EDITOR

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
      ),
    ).rejects.toThrow(ForbiddenError);

    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
  });

  it("Document EDITOR (via explicit override) cannot grant EDITOR permission", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "VIEWER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(null) // target has no override
      .mockResolvedValueOnce(makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "EDITOR")); // actor has explicit EDITOR override

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
      ),
    ).rejects.toThrow(ForbiddenError);

    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
  });

  it("Workspace EDITOR with an explicit VIEWER override cannot share", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(null) // target has no override
      .mockResolvedValueOnce(makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "VIEWER")); // actor has explicit VIEWER override

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
      ),
    ).rejects.toThrow(ForbiddenError);

    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
  });

  it("Workspace EDITOR with an explicit COMMENTER override cannot share", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(null) // target has no override
      .mockResolvedValueOnce(makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "COMMENTER")); // actor has explicit COMMENTER override

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
      ),
    ).rejects.toThrow(ForbiddenError);

    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
  });

  it("Document EDITOR cannot update existing permissions", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER")) // target ALREADY has override
      .mockResolvedValueOnce(null); // actor has no override, inherits EDITOR

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
      ),
    ).rejects.toThrow(ForbiddenError);

    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
  });

  it("Document EDITOR cannot revoke existing permissions", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));

    await expect(
      service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
    ).rejects.toThrow(ForbiddenError);

    expect(mockDocAccessRepo.deleteAccess).not.toHaveBeenCalled();
  });

  it("Document COMMENTER cannot share", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "VIEWER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(null) // target has no override
      .mockResolvedValueOnce(makeOverride(DOCUMENT_ID, ACTOR_USER_ID, "COMMENTER")); // actor is COMMENTER

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
      ),
    ).rejects.toThrow(ForbiddenError);

    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
  });

  it("Document VIEWER cannot share", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "VIEWER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(null) // target has no override
      .mockResolvedValueOnce(null); // actor has no override (inherits VIEWER)

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
      ),
    ).rejects.toThrow(ForbiddenError);

    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
  });

  it("rejects self-sharing with BadRequestError", async () => {
    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, ACTOR_USER_ID, { role: "VIEWER" },
      ),
    ).rejects.toThrow(BadRequestError);

    expect(mockMemberRepo.findMembership).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
  });

  it("sharedById is set from the authenticated actor", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership("sharer-user-id", "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
    mockDocAccessRepo.createAccess.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER", "sharer-user-id"),
    );

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, "sharer-user-id", DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
    );

    expect(result.sharedById).toBe("sharer-user-id");
    expect(mockDocAccessRepo.createAccess).toHaveBeenCalledWith(
      DOCUMENT_ID, TARGET_USER_ID, "VIEWER", "sharer-user-id", expect.anything(),
    );
  });

  it("client-provided sharer IDs cannot override the authenticated actor (rejected by schema)", () => {
    const invalidPayload = { role: "VIEWER", sharedById: "injected-user-id" };
    expect(() => setDocumentAccessSchema.parse(invalidPayload)).toThrow();
  });

  it("existing sharer and createdAt are preserved during permission updates", async () => {
    const ORIGINAL_DATE = new Date("2024-01-01T00:00:00Z");
    const originalRecord = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER", "original-sharer-id");
    originalRecord.createdAt = ORIGINAL_DATE;

    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(originalRecord);

    const updatedRecord = {
      ...originalRecord,
      role: "EDITOR" as const,
      lastModifiedById: ACTOR_USER_ID,
      updatedAt: new Date("2024-06-01T00:00:00Z"),
    };
    mockDocAccessRepo.updateAccess.mockResolvedValue(updatedRecord);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
    );

    expect(result.role).toBe("EDITOR");
    expect(result.sharedById).toBe("original-sharer-id");
    expect(result.lastModifiedById).toBe(ACTOR_USER_ID);
    expect(result.createdAt).toEqual(ORIGINAL_DATE);
    expect(mockDocAccessRepo.updateAccess).toHaveBeenCalledWith(
      DOCUMENT_ID, TARGET_USER_ID, "EDITOR", "VIEWER", ACTOR_USER_ID, expect.anything(),
    );
  });

  it("a recreated grant records the new sharer", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership("sharer-b-id", "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);

    const newRecord = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", "sharer-b-id");
    mockDocAccessRepo.createAccess.mockResolvedValue(newRecord);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, "sharer-b-id", DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    expect(result.sharedById).toBe("sharer-b-id");
    expect(mockDocAccessRepo.createAccess).toHaveBeenCalledWith(
      DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", "sharer-b-id", expect.anything(),
    );
  });
});

// ===========================================================================
// AUTHZ-02: Non-admin sharers may only grant access that increases permission
// ===========================================================================
describe("AUTHZ-02: non-admin sharers cannot downgrade a member's permission", () => {
  const INCREASE_ONLY_MESSAGE =
    "Document editors can only grant access that increases a member's permission";

  /**
   * Arrange the setDocumentAccess query sequence:
   *   findMembership(actor) → docRepo.findById → lockMembershipForUpdate(target)
   *   → findMembership(target) → findByDocumentAndUser(target)
   *   → findByDocumentAndUser(actor)   [non-admin actors only]
   */
  function arrangeShare(opts: {
    actorRole: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
    actorOverride?: "VIEWER" | "COMMENTER" | "EDITOR" | null;
    targetRole: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
    targetOverride?: "VIEWER" | "COMMENTER" | "EDITOR" | null;
  }) {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, opts.actorRole))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, opts.targetRole));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(
        opts.targetOverride ? makeOverride(DOCUMENT_ID, TARGET_USER_ID, opts.targetOverride, "original-sharer") : null,
      )
      .mockResolvedValueOnce(
        opts.actorOverride ? makeOverride(DOCUMENT_ID, ACTOR_USER_ID, opts.actorOverride) : null,
      );
  }

  function expectNoWritesOrNotifications() {
    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  }

  // 1
  it("workspace EDITOR cannot grant VIEWER to a workspace EDITOR (downgrade)", async () => {
    arrangeShare({ actorRole: "EDITOR", targetRole: "EDITOR" });

    const promise = service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
    );
    await expect(promise).rejects.toThrow(ForbiddenError);
    await expect(promise).rejects.toThrow(INCREASE_ONLY_MESSAGE);
    expectNoWritesOrNotifications();
  });

  // 2
  it("workspace EDITOR cannot grant COMMENTER to a workspace EDITOR (downgrade)", async () => {
    arrangeShare({ actorRole: "EDITOR", targetRole: "EDITOR" });

    const promise = service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );
    await expect(promise).rejects.toThrow(ForbiddenError);
    await expect(promise).rejects.toThrow(INCREASE_ONLY_MESSAGE);
    expectNoWritesOrNotifications();
  });

  // 3
  it.each(["VIEWER", "COMMENTER"] as const)(
    "workspace VIEWER with a document EDITOR override cannot grant %s to a workspace EDITOR",
    async (requested) => {
      arrangeShare({ actorRole: "VIEWER", actorOverride: "EDITOR", targetRole: "EDITOR" });

      await expect(
        service.setDocumentAccess(
          WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: requested },
        ),
      ).rejects.toThrow(INCREASE_ONLY_MESSAGE);
      expectNoWritesOrNotifications();
    },
  );

  // 4
  it.each(["VIEWER", "COMMENTER"] as const)(
    "workspace EDITOR restricted by a document %s override cannot share, even an increasing grant",
    async (actorOverride) => {
      arrangeShare({ actorRole: "EDITOR", actorOverride, targetRole: "VIEWER" });

      await expect(
        service.setDocumentAccess(
          WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
        ),
      ).rejects.toThrow("You do not have permission to share this document");
      expectNoWritesOrNotifications();
    },
  );

  // 5
  it("workspace EDITOR can grant COMMENTER to a workspace VIEWER (increase) — records sharer and notifies", async () => {
    arrangeShare({ actorRole: "EDITOR", targetRole: "VIEWER" });
    mockDocAccessRepo.createAccess.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID),
    );

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    expect(result.role).toBe("COMMENTER");
    expect(result.sharedById).toBe(ACTOR_USER_ID);
    expect(mockDocAccessRepo.createAccess).toHaveBeenCalledWith(
      DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID, expect.anything(),
    );
    expect(mockNotifService.createNotification).toHaveBeenCalledOnce();
    expect(mockNotifService.createNotification).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        recipientId: TARGET_USER_ID,
        actorId: ACTOR_USER_ID,
        workspaceId: WORKSPACE_ID,
        documentId: DOCUMENT_ID,
        data: expect.objectContaining({ role: "COMMENTER" }),
      }),
    );
  });

  // 6
  it("workspace EDITOR cannot grant VIEWER to a workspace VIEWER (equal rank)", async () => {
    arrangeShare({ actorRole: "EDITOR", targetRole: "VIEWER" });

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
      ),
    ).rejects.toThrow(INCREASE_ONLY_MESSAGE);
    expectNoWritesOrNotifications();
  });

  // 7
  it.each([
    { actorRole: "EDITOR" as const, actorOverride: null, targetRole: "VIEWER" as const },
    { actorRole: "EDITOR" as const, actorOverride: null, targetRole: "EDITOR" as const },
    { actorRole: "VIEWER" as const, actorOverride: "EDITOR" as const, targetRole: "VIEWER" as const },
  ])(
    "non-admin sharer cannot grant EDITOR (actor $actorRole/override $actorOverride → target $targetRole)",
    async ({ actorRole, actorOverride, targetRole }) => {
      arrangeShare({ actorRole, actorOverride, targetRole });

      await expect(
        service.setDocumentAccess(
          WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
        ),
      ).rejects.toThrow("Document editors cannot grant editor permissions");
      expectNoWritesOrNotifications();
    },
  );

  // 8
  it.each([
    { targetRole: "VIEWER" as const, targetOverride: "COMMENTER" as const, requested: "VIEWER" as const },
    { targetRole: "EDITOR" as const, targetOverride: "COMMENTER" as const, requested: "VIEWER" as const },
    { targetRole: "VIEWER" as const, targetOverride: "VIEWER" as const, requested: "COMMENTER" as const },
  ])(
    "non-admin sharer cannot modify an existing $targetOverride override (target $targetRole → $requested)",
    async ({ targetRole, targetOverride, requested }) => {
      arrangeShare({ actorRole: "EDITOR", targetRole, targetOverride });

      await expect(
        service.setDocumentAccess(
          WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: requested },
        ),
      ).rejects.toThrow("Document editors cannot update existing document access permissions");
      expectNoWritesOrNotifications();
    },
  );

  // 9a
  it.each(["OWNER", "ADMIN"] as const)(
    "%s can still create a downgrading VIEWER override for a workspace EDITOR",
    async (actorRole) => {
      arrangeShare({ actorRole, targetRole: "EDITOR" });
      mockDocAccessRepo.createAccess.mockResolvedValue(
        makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER", ACTOR_USER_ID),
      );

      const result = await service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
      );

      expect(result.role).toBe("VIEWER");
      expect(mockDocAccessRepo.createAccess).toHaveBeenCalledWith(
        DOCUMENT_ID, TARGET_USER_ID, "VIEWER", ACTOR_USER_ID, expect.anything(),
      );
      // OWNER/ADMIN authority does not consult the actor's own override
      expect(mockDocAccessRepo.findByDocumentAndUser).toHaveBeenCalledTimes(1);
    },
  );

  // 9b
  it.each(["OWNER", "ADMIN"] as const)(
    "%s can still update an existing override downward (EDITOR → VIEWER)",
    async (actorRole) => {
      arrangeShare({ actorRole, targetRole: "VIEWER", targetOverride: "EDITOR" });
      mockDocAccessRepo.updateAccess.mockResolvedValue(
        makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER", "original-sharer"),
      );

      const result = await service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "VIEWER" },
      );

      expect(result.role).toBe("VIEWER");
      expect(mockDocAccessRepo.updateAccess).toHaveBeenCalledWith(
        DOCUMENT_ID, TARGET_USER_ID, "VIEWER", "EDITOR", ACTOR_USER_ID, expect.anything(),
      );
      expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
    },
  );

  // 10
  it.each([
    { actorRole: "OWNER" as const, targetRole: "ADMIN" as const },
    { actorRole: "ADMIN" as const, targetRole: "OWNER" as const },
    { actorRole: "EDITOR" as const, targetRole: "ADMIN" as const },
    { actorRole: "EDITOR" as const, targetRole: "OWNER" as const },
  ])(
    "$actorRole actor targeting a workspace $targetRole is still rejected with 400",
    async ({ actorRole, targetRole }) => {
      arrangeShare({ actorRole, targetRole });

      await expect(
        service.setDocumentAccess(
          WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
        ),
      ).rejects.toThrow(BadRequestError);
      expectNoWritesOrNotifications();
    },
  );

  // 11a
  it("self-sharing is still rejected with 400 before any query or lock", async () => {
    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, ACTOR_USER_ID, { role: "COMMENTER" },
      ),
    ).rejects.toThrow(BadRequestError);

    expect(mockMemberRepo.findMembership).not.toHaveBeenCalled();
    expect(mockMemberRepo.lockMembershipForUpdate).not.toHaveBeenCalled();
    expectNoWritesOrNotifications();
  });

  // 11b
  it("non-member target (no lockable membership row) is still rejected with 404", async () => {
    mockMemberRepo.findMembership.mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockMemberRepo.lockMembershipForUpdate.mockResolvedValue(null);

    const promise = service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );
    await expect(promise).rejects.toThrow(NotFoundError);
    await expect(promise).rejects.toThrow("Member not found in this workspace");

    // Only the actor membership was read; the target was never read after the failed lock
    expect(mockMemberRepo.findMembership).toHaveBeenCalledTimes(1);
    expect(mockDocAccessRepo.findByDocumentAndUser).not.toHaveBeenCalled();
    expectNoWritesOrNotifications();
  });

  // 11c
  it("non-member actor is still rejected with 404 Workspace not found before locking", async () => {
    mockMemberRepo.findMembership.mockResolvedValueOnce(null);

    await expect(
      service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
      ),
    ).rejects.toThrow("Workspace not found");

    expect(mockMemberRepo.lockMembershipForUpdate).not.toHaveBeenCalled();
    expectNoWritesOrNotifications();
  });

  // Lock order
  it("locks the target membership row in the transaction before reading the target's role", async () => {
    arrangeShare({ actorRole: "EDITOR", targetRole: "VIEWER" });
    mockDocAccessRepo.createAccess.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID),
    );

    await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    const tx = mockMemberRepo.findMembership.mock.calls[0]?.[2];
    expect(tx).toBeDefined();
    expect(mockMemberRepo.lockMembershipForUpdate).toHaveBeenCalledOnce();
    expect(mockMemberRepo.lockMembershipForUpdate).toHaveBeenCalledWith(WORKSPACE_ID, TARGET_USER_ID, tx);

    const lockOrder = mockMemberRepo.lockMembershipForUpdate.mock.invocationCallOrder[0]!;
    const targetReadOrder = mockMemberRepo.findMembership.mock.invocationCallOrder[1]!;
    const overrideReadOrder = mockDocAccessRepo.findByDocumentAndUser.mock.invocationCallOrder[0]!;
    const createOrder = mockDocAccessRepo.createAccess.mock.invocationCallOrder[0]!;
    expect(lockOrder).toBeLessThan(targetReadOrder);
    expect(lockOrder).toBeLessThan(overrideReadOrder);
    expect(lockOrder).toBeLessThan(createOrder);
  });

  it("runs setDocumentAccess with the shared 10s transaction budget (lock waits count against it)", async () => {
    arrangeShare({ actorRole: "OWNER", targetRole: "VIEWER" });
    mockDocAccessRepo.createAccess.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID),
    );

    await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    expect(vi.mocked(prisma.$transaction)).toHaveBeenCalledWith(expect.any(Function), {
      maxWait: 10000,
      timeout: 10000,
    });
  });

  // 12
  it("maps a concurrent duplicate create (P2002) to ConflictError and emits no notification", async () => {
    arrangeShare({ actorRole: "EDITOR", targetRole: "VIEWER" });
    mockDocAccessRepo.createAccess.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "test",
      }),
    );

    const promise = service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );
    await expect(promise).rejects.toThrow(ConflictError);
    await expect(promise).rejects.toThrow(
      "Document access was changed concurrently. Please refresh and try again.",
    );
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });

  it("does not map other Prisma errors (e.g. P2003) to ConflictError", async () => {
    arrangeShare({ actorRole: "OWNER", targetRole: "VIEWER" });
    const fkError = new Prisma.PrismaClientKnownRequestError("Foreign key constraint failed", {
      code: "P2003",
      clientVersion: "test",
    });
    mockDocAccessRepo.createAccess.mockRejectedValue(fkError);

    const promise = service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );
    await expect(promise).rejects.toBe(fkError);
    await expect(promise).rejects.not.toBeInstanceOf(ConflictError);
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// API-06: access-list visibility follows effective canShare
// ===========================================================================
describe("API-06: getDocumentAccess is visible to anyone with effective canShare", () => {
  const VIEW_DENIED_MESSAGE = "You do not have permission to view access for this document";
  type WsRole = "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
  type DocRole = "VIEWER" | "COMMENTER" | "EDITOR";

  // Underlying data: every workspace role, a restricted editor, a granted viewer, and
  // dormant overrides on the OWNER and ADMIN.
  const MEMBERS = [
    makeMembership("user-owner", "OWNER"),
    makeMembership("user-admin", "ADMIN"),
    makeMembership("user-editor", "EDITOR"),
    makeMembership("user-viewer", "VIEWER"),
    makeMembership("user-restricted", "EDITOR"),
    makeMembership("user-granted", "VIEWER"),
  ];
  const OVERRIDES = [
    makeOverride(DOCUMENT_ID, "user-owner", "VIEWER", "user-admin"), // dormant
    makeOverride(DOCUMENT_ID, "user-admin", "COMMENTER", "user-owner"), // dormant
    makeOverride(DOCUMENT_ID, "user-restricted", "VIEWER", "user-owner"),
    makeOverride(DOCUMENT_ID, "user-granted", "EDITOR", "user-owner"),
  ];

  function row(
    userId: string,
    workspaceRole: WsRole,
    documentRole: DocRole | null,
    effectiveAccess: "ADMINISTRATOR" | DocRole,
    accessSource: "WORKSPACE" | "DOCUMENT",
  ) {
    return {
      userId,
      email: `${userId}@test.com`,
      name: userId,
      workspaceRole,
      documentRole,
      effectiveAccess,
      accessSource,
    };
  }

  const EXPECTED_ROWS = [
    row("user-owner", "OWNER", null, "ADMINISTRATOR", "WORKSPACE"),
    row("user-admin", "ADMIN", null, "ADMINISTRATOR", "WORKSPACE"),
    row("user-editor", "EDITOR", null, "EDITOR", "WORKSPACE"),
    row("user-viewer", "VIEWER", null, "VIEWER", "WORKSPACE"),
    row("user-restricted", "EDITOR", "VIEWER", "VIEWER", "DOCUMENT"),
    row("user-granted", "VIEWER", "EDITOR", "EDITOR", "DOCUMENT"),
  ];

  function arrangeList(actorRole: WsRole, actorOverride: DocRole | null = null) {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, actorRole));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      actorOverride ? makeOverride(DOCUMENT_ID, ACTOR_USER_ID, actorOverride) : null,
    );
    mockMemberRepo.findWorkspaceMembers.mockResolvedValue(MEMBERS);
    mockDocAccessRepo.findByDocumentId.mockResolvedValue(OVERRIDES);
  }

  function expectListNotLoaded() {
    expect(mockMemberRepo.findWorkspaceMembers).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.findByDocumentId).not.toHaveBeenCalled();
  }

  it("workspace EDITOR without an override can view the full list", async () => {
    arrangeList("EDITOR");

    const result = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    expect(result).toEqual(EXPECTED_ROWS);
  });

  it("workspace VIEWER with a document EDITOR override can view the full list", async () => {
    arrangeList("VIEWER", "EDITOR");

    const result = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    expect(result).toEqual(EXPECTED_ROWS);
  });

  it.each(["VIEWER", "COMMENTER"] as const)(
    "workspace EDITOR restricted by a document %s override receives 403 and no list is loaded",
    async (override) => {
      arrangeList("EDITOR", override);

      const promise = service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);
      await expect(promise).rejects.toThrow(ForbiddenError);
      await expect(promise).rejects.toThrow(VIEW_DENIED_MESSAGE);
      expectListNotLoaded();
    },
  );

  it("workspace VIEWER without an EDITOR override receives 403 and no list is loaded", async () => {
    arrangeList("VIEWER");

    await expect(
      service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow(VIEW_DENIED_MESSAGE);
    expectListNotLoaded();
  });

  it("document COMMENTER (workspace VIEWER with a COMMENTER override) receives 403", async () => {
    arrangeList("VIEWER", "COMMENTER");

    await expect(
      service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow(VIEW_DENIED_MESSAGE);
    expectListNotLoaded();
  });

  it.each(["OWNER", "ADMIN"] as const)(
    "%s still views the full list with dormant OWNER/ADMIN overrides hidden",
    async (role) => {
      arrangeList(role, "VIEWER"); // the actor's own override is dormant too

      const result = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

      expect(result).toEqual(EXPECTED_ROWS);
      // Dormant overrides are not even read for OWNER/ADMIN actors
      expect(mockDocAccessRepo.findByDocumentAndUser).not.toHaveBeenCalled();
    },
  );

  it("an authorized editor receives exactly the same data as an OWNER", async () => {
    arrangeList("OWNER");
    const ownerView = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    vi.clearAllMocks();
    arrangeList("EDITOR");
    const editorView = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    expect(editorView).toEqual(ownerView);
  });

  it("returned rows expose only the access-list fields (no sharer, timestamps or previous roles)", async () => {
    arrangeList("EDITOR");

    const result = await service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);

    for (const dto of result) {
      expect(Object.keys(dto).sort()).toEqual(
        ["accessSource", "documentRole", "effectiveAccess", "email", "name", "userId", "workspaceRole"],
      );
    }
  });

  it("non-member receives 404 before any document or access-list query", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(null);

    await expect(
      service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID),
    ).rejects.toThrow("Workspace not found");
    expect(mockDocRepo.findById).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.findByDocumentAndUser).not.toHaveBeenCalled();
    expectListNotLoaded();
  });

  it("a missing or cross-workspace document returns 404 before the permission check, even for a VIEWER", async () => {
    arrangeList("VIEWER");
    mockDocRepo.findById.mockResolvedValue(null); // not found within the requested workspace

    const promise = service.getDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID);
    await expect(promise).rejects.toThrow(NotFoundError);
    await expect(promise).rejects.toThrow("Document not found");

    // The lookup is scoped to the requested workspace
    expect(mockDocRepo.findById).toHaveBeenCalledWith(WORKSPACE_ID, DOCUMENT_ID, expect.anything());
    expect(mockDocAccessRepo.findByDocumentAndUser).not.toHaveBeenCalled();
    expectListNotLoaded();
  });

  it("an editor who can view the list still cannot remove an override", async () => {
    mockMemberRepo.findMembership.mockResolvedValue(makeMembership(ACTOR_USER_ID, "EDITOR"));

    await expect(
      service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
    ).rejects.toThrow("You do not have permission to manage document access in this workspace");
    expect(mockDocAccessRepo.deleteAccess).not.toHaveBeenCalled();
  });

  it("an editor who can view the list still cannot update an existing override", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER")) // existing target override
      .mockResolvedValueOnce(null); // actor inherits EDITOR

    await expect(
      service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" }),
    ).rejects.toThrow("Document editors cannot update existing document access permissions");
    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// lastModifiedById: original sharer is preserved; the latest modifier is recorded
// ===========================================================================
describe("lastModifiedById tracking on document access overrides", () => {
  const ORIGINAL_DATE = new Date("2024-01-01T00:00:00Z");
  const EARLIER_UPDATE = new Date("2024-03-01T00:00:00Z");

  function arrangeAdminActor(targetRole: "EDITOR" | "VIEWER" = "VIEWER") {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "ADMIN"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, targetRole));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
  }

  it("creation records the actor as the original sharer and leaves the modifier null", async () => {
    arrangeAdminActor();
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(null);
    mockDocAccessRepo.createAccess.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID),
    );

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    expect(result.sharedById).toBe(ACTOR_USER_ID);
    expect(result.lastModifiedById).toBeNull();
    expect(mockDocAccessRepo.createAccess).toHaveBeenCalledWith(
      DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID, expect.anything(),
    );
    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
  });

  it("a later update by another actor replaces the modifier but keeps the original sharer and createdAt", async () => {
    arrangeAdminActor();
    const existing = {
      ...makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER", "original-sharer", "first-admin"),
      createdAt: ORIGINAL_DATE,
      updatedAt: EARLIER_UPDATE,
    };
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(existing);
    mockDocAccessRepo.updateAccess.mockResolvedValue({
      ...existing,
      role: "EDITOR",
      lastModifiedById: ACTOR_USER_ID,
      updatedAt: new Date("2024-06-01T00:00:00Z"),
    });

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
    );

    // The service passes the authenticated actor, never the previous modifier or the sharer
    expect(mockDocAccessRepo.updateAccess).toHaveBeenCalledWith(
      DOCUMENT_ID, TARGET_USER_ID, "EDITOR", "VIEWER", ACTOR_USER_ID, expect.anything(),
    );
    expect(result.lastModifiedById).toBe(ACTOR_USER_ID);
    expect(result.sharedById).toBe("original-sharer");
    expect(result.createdAt).toEqual(ORIGINAL_DATE);
  });

  it("requesting the same role is not a modification: no write, modifier and updatedAt unchanged", async () => {
    arrangeAdminActor();
    const existing = {
      ...makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", "original-sharer", "prior-admin"),
      createdAt: ORIGINAL_DATE,
      updatedAt: EARLIER_UPDATE,
    };
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(existing);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
    expect(result.lastModifiedById).toBe("prior-admin");
    expect(result.sharedById).toBe("original-sharer");
    expect(result.updatedAt).toEqual(EARLIER_UPDATE);
  });

  it("a rejected non-admin update never writes a modifier", async () => {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "EDITOR"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser
      .mockResolvedValueOnce(makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER", "original-sharer"))
      .mockResolvedValueOnce(null); // actor inherits EDITOR

    await expect(
      service.setDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" }),
    ).rejects.toThrow(ForbiddenError);

    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
  });

  it("the DTO maps a missing modifier to null and passes a present one through", () => {
    const base = { id: "a", documentId: "d", userId: "u", role: "VIEWER" as const, createdAt: NOW, updatedAt: NOW };

    expect(toDocumentAccessDTO(base).lastModifiedById).toBeNull();
    expect(toDocumentAccessDTO({ ...base, lastModifiedById: null }).lastModifiedById).toBeNull();
    expect(toDocumentAccessDTO({ ...base, lastModifiedById: "admin-1" }).lastModifiedById).toBe("admin-1");
  });
});

// ===========================================================================
// API-07: setDocumentAccessWithOutcome reports whether an override was created
// ===========================================================================
describe("API-07: setDocumentAccessWithOutcome", () => {
  /**
   * OWNER actor (admins never look up their own override), target workspace VIEWER, and an
   * optional existing override for the target.
   */
  function arrangeOwnerShare(targetOverride: "VIEWER" | "COMMENTER" | null) {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValueOnce(
      targetOverride
        ? makeOverride(DOCUMENT_ID, TARGET_USER_ID, targetOverride, "original-sharer")
        : null,
    );
  }

  function setWithOutcome(role: "VIEWER" | "COMMENTER" | "EDITOR") {
    return service.setDocumentAccessWithOutcome(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role },
    );
  }

  it("create: returns created: true with the new override", async () => {
    arrangeOwnerShare(null);
    const created = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID);
    mockDocAccessRepo.createAccess.mockResolvedValue(created as any);

    const result = await setWithOutcome("COMMENTER");

    expect(result).toEqual({ access: toDocumentAccessDTO(created), created: true });
    expect(mockDocAccessRepo.createAccess).toHaveBeenCalledOnce();
    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).toHaveBeenCalledOnce();
  });

  it("update: returns created: false with the updated override", async () => {
    arrangeOwnerShare("VIEWER");
    const updated = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", "original-sharer", ACTOR_USER_ID);
    mockDocAccessRepo.updateAccess.mockResolvedValue(updated as any);

    const result = await setWithOutcome("COMMENTER");

    expect(result).toEqual({ access: toDocumentAccessDTO(updated), created: false });
    expect(mockDocAccessRepo.updateAccess).toHaveBeenCalledOnce();
    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).toHaveBeenCalledOnce();
  });

  it("no-op (same role): returns created: false with the existing override, writes and notifies nothing", async () => {
    arrangeOwnerShare("COMMENTER");

    const result = await setWithOutcome("COMMENTER");

    expect(result).toEqual({
      access: toDocumentAccessDTO(
        makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", "original-sharer"),
      ),
      created: false,
    });
    expect(mockDocAccessRepo.createAccess).not.toHaveBeenCalled();
    expect(mockDocAccessRepo.updateAccess).not.toHaveBeenCalled();
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });

  it("setDocumentAccess still returns the plain DocumentAccessDTO", async () => {
    arrangeOwnerShare(null);
    const created = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "COMMENTER", ACTOR_USER_ID);
    mockDocAccessRepo.createAccess.mockResolvedValue(created as any);

    const result = await service.setDocumentAccess(
      WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "COMMENTER" },
    );

    expect(result).toEqual(toDocumentAccessDTO(created));
    expect(result).not.toHaveProperty("created");
    expect(result).not.toHaveProperty("access");
  });

  it("a concurrent duplicate create (P2002) is still a 409 ConflictError with no notification", async () => {
    arrangeOwnerShare(null);
    mockDocAccessRepo.createAccess.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "test",
      }),
    );

    const promise = setWithOutcome("COMMENTER");

    await expect(promise).rejects.toBeInstanceOf(ConflictError);
    await expect(promise).rejects.toMatchObject({
      statusCode: 409,
      message: "Document access was changed concurrently. Please refresh and try again.",
    });
    expect(mockNotifService.createNotification).not.toHaveBeenCalled();
  });
});

// ===========================================================================
// RT-02: post-commit realtime push of persisted notifications
// ===========================================================================
describe("RT-02: notification:created push after commit", () => {
  function makePersistedNotification(eventType: string) {
    return {
      id: "notif-001",
      eventType,
      recipientId: TARGET_USER_ID,
      actorId: ACTOR_USER_ID,
      workspaceId: WORKSPACE_ID,
      documentId: DOCUMENT_ID,
      data: {},
      readAt: null,
      createdAt: NOW,
      actor: { id: ACTOR_USER_ID, name: "Actor" },
    } as any;
  }

  /** Records transaction start/commit and emitter calls in order. */
  function trackTransactionAndEmits(): string[] {
    const steps: string[] = [];
    vi.mocked(prisma.$transaction).mockImplementation((async (callback: any) => {
      steps.push("transaction:start");
      const txResult = await callback({});
      steps.push("transaction:commit");
      return txResult;
    }) as any);
    mockNotificationEmitter.emitNotificationsCreated.mockImplementation(() => {
      steps.push("emitter:emitNotificationsCreated");
    });
    return steps;
  }

  /** Makes the transaction reject after its callback completed (failed commit). */
  function failCommit() {
    vi.mocked(prisma.$transaction).mockImplementation((async (callback: any) => {
      await callback({});
      throw new Error("commit failed");
    }) as any);
  }

  function arrangeOwnerShare(targetOverride: "VIEWER" | "EDITOR" | null) {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(makeMembership(TARGET_USER_ID, "VIEWER"));
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValueOnce(
      targetOverride ? (makeOverride(DOCUMENT_ID, TARGET_USER_ID, targetOverride) as any) : null,
    );
  }

  function arrangeRemoval(targetIsMember: boolean) {
    mockMemberRepo.findMembership
      .mockResolvedValueOnce(makeMembership(ACTOR_USER_ID, "OWNER"))
      .mockResolvedValueOnce(targetIsMember ? makeMembership(TARGET_USER_ID, "EDITOR") : null);
    mockDocRepo.findById.mockResolvedValue(makeDocument());
    mockDocAccessRepo.findByDocumentAndUser.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
    mockDocAccessRepo.deleteAccess.mockResolvedValue(
      makeOverride(DOCUMENT_ID, TARGET_USER_ID, "VIEWER") as any,
    );
  }

  // The file-level beforeEach (vi.resetAllMocks) restores the default pass-through
  // $transaction implementation from the prisma mock factory before every test.

  describe("setDocumentAccessWithOutcome() — create branch", () => {
    it("emits the OVERRIDE_CREATED notification once, after commit; response unchanged", async () => {
      arrangeOwnerShare(null);
      const created = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR", ACTOR_USER_ID);
      mockDocAccessRepo.createAccess.mockResolvedValue(created as any);
      const notification = makePersistedNotification("DOCUMENT_ACCESS_OVERRIDE_CREATED");
      mockNotifService.createNotification.mockResolvedValueOnce(notification);
      const steps = trackTransactionAndEmits();

      const result = await service.setDocumentAccessWithOutcome(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
      );

      expect(result).toEqual({ access: toDocumentAccessDTO(created), created: true });
      expect(result).not.toHaveProperty("notification");
      expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledTimes(1);
      expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledWith([notification]);
      expect(steps).toEqual([
        "transaction:start",
        "transaction:commit",
        "emitter:emitNotificationsCreated",
      ]);
    });

    it("setDocumentAccess (wrapper) also emits once and still returns the plain DTO", async () => {
      arrangeOwnerShare(null);
      const created = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR", ACTOR_USER_ID);
      mockDocAccessRepo.createAccess.mockResolvedValue(created as any);
      mockNotifService.createNotification.mockResolvedValueOnce(
        makePersistedNotification("DOCUMENT_ACCESS_OVERRIDE_CREATED"),
      );

      const result = await service.setDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
      );

      expect(result).toEqual(toDocumentAccessDTO(created));
      expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledTimes(1);
    });

    it("does not emit when createNotification returns null", async () => {
      arrangeOwnerShare(null);
      mockDocAccessRepo.createAccess.mockResolvedValue(
        makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR", ACTOR_USER_ID) as any,
      );
      mockNotifService.createNotification.mockResolvedValueOnce(null);

      await service.setDocumentAccessWithOutcome(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
      );

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("does not emit when the transaction rejects after the notification was created", async () => {
      arrangeOwnerShare(null);
      mockDocAccessRepo.createAccess.mockResolvedValue(
        makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR", ACTOR_USER_ID) as any,
      );
      mockNotifService.createNotification.mockResolvedValueOnce(
        makePersistedNotification("DOCUMENT_ACCESS_OVERRIDE_CREATED"),
      );
      failCommit();

      await expect(
        service.setDocumentAccessWithOutcome(
          WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
        ),
      ).rejects.toThrow("commit failed");

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("does not emit when a concurrent duplicate create (P2002) rolls back", async () => {
      arrangeOwnerShare(null);
      mockDocAccessRepo.createAccess.mockRejectedValue(
        new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
          code: "P2002",
          clientVersion: "test",
        }),
      );

      await expect(
        service.setDocumentAccessWithOutcome(
          WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
        ),
      ).rejects.toBeInstanceOf(ConflictError);

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });
  });

  describe("setDocumentAccessWithOutcome() — update branch", () => {
    it("emits the OVERRIDE_CHANGED notification once, after commit; response unchanged", async () => {
      arrangeOwnerShare("VIEWER");
      const updated = makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR", null, ACTOR_USER_ID);
      mockDocAccessRepo.updateAccess.mockResolvedValue(updated as any);
      const notification = makePersistedNotification("DOCUMENT_ACCESS_OVERRIDE_CHANGED");
      mockNotifService.createNotification.mockResolvedValueOnce(notification);
      const steps = trackTransactionAndEmits();

      const result = await service.setDocumentAccessWithOutcome(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
      );

      expect(result).toEqual({ access: toDocumentAccessDTO(updated), created: false });
      expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledTimes(1);
      expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledWith([notification]);
      expect(steps).toEqual([
        "transaction:start",
        "transaction:commit",
        "emitter:emitNotificationsCreated",
      ]);
    });

    it("does not emit when createNotification returns null", async () => {
      arrangeOwnerShare("VIEWER");
      mockDocAccessRepo.updateAccess.mockResolvedValue(
        makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR", null, ACTOR_USER_ID) as any,
      );
      mockNotifService.createNotification.mockResolvedValueOnce(null);

      await service.setDocumentAccessWithOutcome(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
      );

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("does not emit when the transaction rejects after the notification was created", async () => {
      arrangeOwnerShare("VIEWER");
      mockDocAccessRepo.updateAccess.mockResolvedValue(
        makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR", null, ACTOR_USER_ID) as any,
      );
      mockNotifService.createNotification.mockResolvedValueOnce(
        makePersistedNotification("DOCUMENT_ACCESS_OVERRIDE_CHANGED"),
      );
      failCommit();

      await expect(
        service.setDocumentAccessWithOutcome(
          WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
        ),
      ).rejects.toThrow("commit failed");

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("does not emit for the no-op (same role) path", async () => {
      arrangeOwnerShare("EDITOR");

      const result = await service.setDocumentAccessWithOutcome(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
      );

      expect(result.created).toBe(false);
      expect(result).not.toHaveProperty("notification");
      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });
  });

  describe("removeDocumentAccess()", () => {
    it("emits the OVERRIDE_REMOVED notification once, after commit; response unchanged", async () => {
      arrangeRemoval(true);
      const notification = makePersistedNotification("DOCUMENT_ACCESS_OVERRIDE_REMOVED");
      mockNotifService.createNotification.mockResolvedValueOnce(notification);
      const steps = trackTransactionAndEmits();

      const result = await service.removeDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID,
      );

      expect(result).toEqual({ message: "Document access override removed successfully" });
      expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledTimes(1);
      expect(mockNotificationEmitter.emitNotificationsCreated).toHaveBeenCalledWith([notification]);
      expect(steps).toEqual([
        "transaction:start",
        "transaction:commit",
        "emitter:emitNotificationsCreated",
      ]);
    });

    it("does not emit for a departed member (no notification is created)", async () => {
      arrangeRemoval(false);

      const result = await service.removeDocumentAccess(
        WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID,
      );

      expect(result).toEqual({ message: "Document access override removed successfully" });
      expect(mockNotifService.createNotification).not.toHaveBeenCalled();
      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("does not emit when createNotification returns null", async () => {
      arrangeRemoval(true);
      mockNotifService.createNotification.mockResolvedValueOnce(null);

      await service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID);

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("does not emit when the transaction rejects after the notification was created", async () => {
      arrangeRemoval(true);
      mockNotifService.createNotification.mockResolvedValueOnce(
        makePersistedNotification("DOCUMENT_ACCESS_OVERRIDE_REMOVED"),
      );
      failCommit();

      await expect(
        service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
      ).rejects.toThrow("commit failed");

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });
  });

  // NOTIF-02: an internal notification validation failure aborts the operation as a 500
  describe("NOTIF-02: InternalNotificationValidationError from createNotification", () => {
    it("setDocumentAccessWithOutcome (create) rejects with it and emits nothing", async () => {
      arrangeOwnerShare(null);
      mockDocAccessRepo.createAccess.mockResolvedValue(
        makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR", ACTOR_USER_ID) as any,
      );
      const internalError = new InternalNotificationValidationError();
      mockNotifService.createNotification.mockRejectedValueOnce(internalError);

      await expect(
        service.setDocumentAccessWithOutcome(
          WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
        ),
      ).rejects.toBe(internalError);

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("setDocumentAccessWithOutcome (update) rejects with it and emits nothing", async () => {
      arrangeOwnerShare("VIEWER");
      mockDocAccessRepo.updateAccess.mockResolvedValue(
        makeOverride(DOCUMENT_ID, TARGET_USER_ID, "EDITOR", null, ACTOR_USER_ID) as any,
      );
      const internalError = new InternalNotificationValidationError();
      mockNotifService.createNotification.mockRejectedValueOnce(internalError);

      await expect(
        service.setDocumentAccessWithOutcome(
          WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID, { role: "EDITOR" },
        ),
      ).rejects.toBe(internalError);

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });

    it("removeDocumentAccess rejects with it and emits nothing", async () => {
      arrangeRemoval(true);
      const internalError = new InternalNotificationValidationError();
      mockNotifService.createNotification.mockRejectedValueOnce(internalError);

      await expect(
        service.removeDocumentAccess(WORKSPACE_ID, ACTOR_USER_ID, DOCUMENT_ID, TARGET_USER_ID),
      ).rejects.toBe(internalError);

      expect(mockNotificationEmitter.emitNotificationsCreated).not.toHaveBeenCalled();
    });
  });
});

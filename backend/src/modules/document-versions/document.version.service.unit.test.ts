import { beforeEach, describe, expect, it, vi } from "vitest";

import { NotFoundError, ConflictError, ForbiddenError } from "../../errors/app.error.js";
import { documentRepository } from "../documents/document.repository.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { documentContentRepository } from "../document-content/document-content.repository.js";
import { prdRepository } from "../prd/prd.repository.js";
import { documentVersionRepository } from "./document-version.repository.js";
import {
  AUTO_VERSION_NAME,
  DocumentVersionService,
  VERSION_LIMIT_MESSAGE,
} from "./document-version.service.js";
import {
  registerCollaborationHooks,
  type CollaborationHooks,
} from "../collaboration/collab.hooks.js";

// These tests isolate service-level result-to-error mapping. Repository and
// access behavior are covered by the real-PostgreSQL integration suite.
vi.mock("../documents/document.repository.js", () => ({
  documentRepository: {
    findByIdForMember: vi.fn(),
  },
}));

vi.mock("../document-access/document-access.service.js", () => ({
  documentAccessService: {
    resolveDocumentAccess: vi.fn(),
  },
}));

vi.mock("../document-content/document-content.repository.js", () => ({
  documentContentRepository: {
    findByDocumentId: vi.fn(),
  },
}));

vi.mock("./document-version.repository.js", () => ({
  documentVersionRepository: {
    findLatestByDocumentId: vi.fn(),
    createVersion: vi.fn(),
    restoreVersion: vi.fn(),
    listVersions: vi.fn(),
    findByVersionNumber: vi.fn(),
    replaceAutoVersion: vi.fn(),
    deleteVersion: vi.fn(),
  },
}));

vi.mock("../prd/prd.repository.js", () => ({
  prdRepository: {
    findApprovedVersionNumber: vi.fn(async () => null),
  },
}));

const service = new DocumentVersionService();

const DOCUMENT_ID = "test-document-id";
const WORKSPACE_ID = "test-workspace-id";
const ACTOR_ID = "test-editor-id";

beforeEach(() => {
  vi.clearAllMocks();

  vi.mocked(documentRepository.findByIdForMember).mockResolvedValue({
    id: DOCUMENT_ID,
    workspaceId: WORKSPACE_ID,
  } as never);

  vi.mocked(documentAccessService.resolveDocumentAccess).mockResolvedValue({
    canRead: true,
    canComment: true,
    canEdit: true,
    canManageAccess: true,
    canShare: true,
  } as never);
});

describe("DocumentVersionService — restore result mapping", () => {
  it("maps VERSION_NOT_FOUND to NotFoundError", async () => {
    vi.mocked(documentVersionRepository.restoreVersion).mockResolvedValue({
      status: "VERSION_NOT_FOUND",
    });

    await expect(
      service.restoreVersion(DOCUMENT_ID, 12, ACTOR_ID, {
        expectedRevision: 4,
      }),
    ).rejects.toThrow(NotFoundError);

    await expect(
      service.restoreVersion(DOCUMENT_ID, 12, ACTOR_ID, {
        expectedRevision: 4,
      }),
    ).rejects.toThrow("Version not found");
  });

  it("maps CONTENT_NOT_FOUND to NotFoundError", async () => {
    vi.mocked(documentVersionRepository.restoreVersion).mockResolvedValue({
      status: "CONTENT_NOT_FOUND",
    });

    await expect(
      service.restoreVersion(DOCUMENT_ID, 1, ACTOR_ID, {
        expectedRevision: 4,
      }),
    ).rejects.toThrow(NotFoundError);

    await expect(
      service.restoreVersion(DOCUMENT_ID, 1, ACTOR_ID, {
        expectedRevision: 4,
      }),
    ).rejects.toThrow("Document content not found");
  });

  it("maps CONTENT_CONFLICT to ConflictError with expected and current revisions", async () => {
    vi.mocked(documentVersionRepository.restoreVersion).mockResolvedValue({
      status: "CONTENT_CONFLICT",
      currentRevision: 7,
    });

    await expect(
      service.restoreVersion(DOCUMENT_ID, 1, ACTOR_ID, {
        expectedRevision: 4,
      }),
    ).rejects.toThrow(ConflictError);

    await expect(
      service.restoreVersion(DOCUMENT_ID, 1, ACTOR_ID, {
        expectedRevision: 4,
      }),
    ).rejects.toThrow(/Expected revision 4, but current revision is 7/);
  });

  it("maps VERSION_NUMBER_CONFLICT to ConflictError", async () => {
    vi.mocked(documentVersionRepository.restoreVersion).mockResolvedValue({
      status: "VERSION_NUMBER_CONFLICT",
    });

    await expect(
      service.restoreVersion(DOCUMENT_ID, 1, ACTOR_ID, {
        expectedRevision: 4,
      }),
    ).rejects.toThrow(ConflictError);

    await expect(
      service.restoreVersion(DOCUMENT_ID, 1, ACTOR_ID, {
        expectedRevision: 4,
      }),
    ).rejects.toThrow(/concurrent version creation collision/);
  });

  it("maps LIMIT_REACHED to ConflictError with the version-limit message, and resets no session", async () => {
    vi.mocked(documentVersionRepository.restoreVersion).mockResolvedValue({
      status: "LIMIT_REACHED",
    });
    const { target, unregister } = withFlushHook();
    try {
      const promise = service.restoreVersion(DOCUMENT_ID, 1, ACTOR_ID, {});

      await expect(promise).rejects.toBeInstanceOf(ConflictError);
      await expect(promise).rejects.toThrow(VERSION_LIMIT_MESSAGE);
      expect(target.documentContentReset).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });
});

describe("DocumentVersionService — missing current content", () => {
  it("throws NotFoundError and does not create a version when DocumentContent is missing", async () => {
    vi.mocked(documentContentRepository.findByDocumentId).mockResolvedValue(null);

    await expect(
      service.createVersion(DOCUMENT_ID, ACTOR_ID, {
        expectedRevision: 1,
      }),
    ).rejects.toThrow(NotFoundError);

    expect(documentVersionRepository.findLatestByDocumentId).not.toHaveBeenCalled();
    expect(documentVersionRepository.createVersion).not.toHaveBeenCalled();
  });
});

// SEC-08: the document lookup is membership-scoped, so for a non-member an existing document
// in another workspace is indistinguishable from a nonexistent one, on every version endpoint.
describe("DocumentVersionService — non-members cannot infer document existence (SEC-08)", () => {
  it.each([
    ["createVersion", () => service.createVersion(DOCUMENT_ID, ACTOR_ID, { expectedRevision: 1 })],
    ["listVersions", () => service.listVersions(DOCUMENT_ID, ACTOR_ID)],
    ["getVersionByNumber", () => service.getVersionByNumber(DOCUMENT_ID, 1, ACTOR_ID)],
    ["restoreVersion", () => service.restoreVersion(DOCUMENT_ID, 1, ACTOR_ID, { expectedRevision: 1 })],
    ["deleteVersion", () => service.deleteVersion(DOCUMENT_ID, 1, ACTOR_ID)],
  ] as const)(
    "%s: a document not visible to the actor yields exactly 404 Document not found",
    async (_label, call) => {
      vi.mocked(documentRepository.findByIdForMember).mockResolvedValue(null);

      const promise = call();
      await expect(promise).rejects.toBeInstanceOf(NotFoundError);
      await expect(promise).rejects.toThrow("Document not found");

      expect(documentRepository.findByIdForMember).toHaveBeenCalledWith(DOCUMENT_ID, ACTOR_ID);
      expect(documentAccessService.resolveDocumentAccess).not.toHaveBeenCalled();
      expect(documentContentRepository.findByDocumentId).not.toHaveBeenCalled();
      expect(documentVersionRepository.listVersions).not.toHaveBeenCalled();
      expect(documentVersionRepository.findByVersionNumber).not.toHaveBeenCalled();
      expect(documentVersionRepository.restoreVersion).not.toHaveBeenCalled();
      expect(documentVersionRepository.createVersion).not.toHaveBeenCalled();
      expect(documentVersionRepository.deleteVersion).not.toHaveBeenCalled();
    },
  );
});

describe("DocumentVersionService.deleteVersion — workspace owners and admins only", () => {
  function accessWith(canManageAccess: boolean) {
    vi.mocked(documentAccessService.resolveDocumentAccess).mockResolvedValue({
      canRead: true,
      canComment: true,
      canEdit: true,
      canManageAccess,
      canShare: true,
    } as never);
  }

  it("refuses an editor who is not an owner or admin with 403, deleting nothing", async () => {
    accessWith(false);

    const promise = service.deleteVersion(DOCUMENT_ID, 3, ACTOR_ID);

    await expect(promise).rejects.toBeInstanceOf(ForbiddenError);
    await expect(promise).rejects.toThrow("Only workspace owners and admins can delete versions");
    expect(documentVersionRepository.deleteVersion).not.toHaveBeenCalled();
  });

  it("deletes the version for an owner or admin and returns what was deleted", async () => {
    accessWith(true);
    const deleted = { versionNumber: 3, kind: "MANUAL" as const, name: "Final draft" };
    vi.mocked(documentVersionRepository.deleteVersion).mockResolvedValue(deleted);

    const result = await service.deleteVersion(DOCUMENT_ID, 3, ACTOR_ID);

    expect(result).toEqual(deleted);
    expect(documentVersionRepository.deleteVersion).toHaveBeenCalledWith(DOCUMENT_ID, 3);
    expect(documentAccessService.resolveDocumentAccess).toHaveBeenCalledWith(
      WORKSPACE_ID,
      DOCUMENT_ID,
      ACTOR_ID,
    );
  });

  it("refuses the approved version of a PRD with 409, deleting nothing", async () => {
    accessWith(true);
    vi.mocked(prdRepository.findApprovedVersionNumber).mockResolvedValueOnce(3);

    await expect(service.deleteVersion(DOCUMENT_ID, 3, ACTOR_ID)).rejects.toBeInstanceOf(
      ConflictError,
    );
    expect(documentVersionRepository.deleteVersion).not.toHaveBeenCalled();
  });

  it("answers 404 Version not found when there is no such version", async () => {
    accessWith(true);
    vi.mocked(documentVersionRepository.deleteVersion).mockResolvedValue(null);

    const promise = service.deleteVersion(DOCUMENT_ID, 99, ACTOR_ID);

    await expect(promise).rejects.toBeInstanceOf(NotFoundError);
    await expect(promise).rejects.toThrow("Version not found");
  });
});

// ─── Minimal history with real-time collaboration ────────────────────────────

function proseMirror(text: string) {
  return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] };
}

function versionRecord(versionNumber: number, content: unknown, extra: object = {}) {
  return {
    id: `version-${versionNumber}`,
    documentId: DOCUMENT_ID,
    versionNumber,
    content,
    createdById: ACTOR_ID,
    createdAt: new Date("2026-12-01T00:00:00.000Z"),
    createdBy: null,
    ...extra,
  };
}

/** Registers a hook target whose flushDocument records when it ran. */
function withFlushHook() {
  const calls: string[] = [];
  const target = {
    documentsDeleted: vi.fn(),
    workspaceDeleted: vi.fn(),
    membershipRevoked: vi.fn(),
    memberAccessChanged: vi.fn(),
    documentContentReset: vi.fn(),
    commentChanged: vi.fn(),
    prdChanged: vi.fn(),
    blogChanged: vi.fn(),
    paperChanged: vi.fn(),
    resumeChanged: vi.fn(),
    flushDocument: vi.fn<CollaborationHooks["flushDocument"]>(async (documentId) => {
      calls.push(`flush:${documentId}`);
    }),
  };
  const unregister = registerCollaborationHooks(target);
  return { target, calls, unregister };
}

describe("DocumentVersionService.createVersion — live documents", () => {
  beforeEach(() => {
    vi.mocked(documentContentRepository.findByDocumentId).mockImplementation(async () => ({
      id: "content-1",
      documentId: DOCUMENT_ID,
      content: proseMirror("current"),
      revision: 9,
      createdAt: new Date(),
      updatedAt: new Date(),
    }) as never);
    vi.mocked(documentVersionRepository.findLatestByDocumentId).mockResolvedValue(null);
    vi.mocked(documentVersionRepository.createVersion).mockResolvedValue({
      status: "SUCCESS",
      data: versionRecord(3, proseMirror("current"), { kind: "MANUAL", name: "Final draft" }),
    });
  });

  it("saves the live session before reading the content", async () => {
    const { target, unregister } = withFlushHook();
    try {
      await service.createVersion(DOCUMENT_ID, ACTOR_ID, {});

      expect(target.flushDocument).toHaveBeenCalledWith(DOCUMENT_ID);
      expect(target.flushDocument.mock.invocationCallOrder[0]!).toBeLessThan(
        vi.mocked(documentContentRepository.findByDocumentId).mock.invocationCallOrder[0]!,
      );
    } finally {
      unregister();
    }
  });

  it("accepts a request without expectedRevision and stores the optional name as MANUAL", async () => {
    const result = await service.createVersion(DOCUMENT_ID, ACTOR_ID, { name: "Final draft" });

    expect(result.isDuplicate).toBe(false);
    expect(result.version).toMatchObject({ kind: "MANUAL", name: "Final draft" });
    expect(documentVersionRepository.createVersion).toHaveBeenCalledWith(
      DOCUMENT_ID,
      proseMirror("current"),
      ACTOR_ID,
      { kind: "MANUAL", name: "Final draft" },
    );
  });

  it("still rejects a stale expectedRevision when one is sent", async () => {
    await expect(
      service.createVersion(DOCUMENT_ID, ACTOR_ID, { expectedRevision: 8 }),
    ).rejects.toBeInstanceOf(ConflictError);
    expect(documentVersionRepository.createVersion).not.toHaveBeenCalled();
  });

  it("compares against the latest version that is not the automatic one", async () => {
    vi.mocked(documentVersionRepository.findLatestByDocumentId).mockResolvedValue(
      versionRecord(2, proseMirror("current")) as never,
    );

    const result = await service.createVersion(DOCUMENT_ID, ACTOR_ID, {});

    expect(documentVersionRepository.findLatestByDocumentId).toHaveBeenCalledWith(DOCUMENT_ID, {
      excludeAuto: true,
    });
    expect(result.isDuplicate).toBe(true);
    expect(result.version).toMatchObject({ versionNumber: 2, kind: "MANUAL", name: null });
    expect(documentVersionRepository.createVersion).not.toHaveBeenCalled();
  });

  it("maps LIMIT_REACHED to ConflictError with the version-limit message", async () => {
    vi.mocked(documentVersionRepository.createVersion).mockResolvedValue({ status: "LIMIT_REACHED" });

    const promise = service.createVersion(DOCUMENT_ID, ACTOR_ID, { name: "One more" });

    await expect(promise).rejects.toBeInstanceOf(ConflictError);
    await expect(promise).rejects.toThrow(VERSION_LIMIT_MESSAGE);
    expect(VERSION_LIMIT_MESSAGE).toContain("100 named versions");
  });

  it("maps NOT_FOUND (document deleted meanwhile) to 404 Document not found", async () => {
    vi.mocked(documentVersionRepository.createVersion).mockResolvedValue({ status: "NOT_FOUND" });

    const promise = service.createVersion(DOCUMENT_ID, ACTOR_ID, {});

    await expect(promise).rejects.toBeInstanceOf(NotFoundError);
    await expect(promise).rejects.toThrow("Document not found");
  });
});

describe("DocumentVersionService.restoreVersion — live documents", () => {
  it("saves the live session first and passes an omitted expectedRevision through", async () => {
    vi.mocked(documentVersionRepository.restoreVersion).mockResolvedValue({
      status: "VERSION_NOT_FOUND",
    });
    const { target, unregister } = withFlushHook();
    try {
      await expect(service.restoreVersion(DOCUMENT_ID, 2, ACTOR_ID, {})).rejects.toBeInstanceOf(
        NotFoundError,
      );

      expect(target.flushDocument).toHaveBeenCalledWith(DOCUMENT_ID);
      expect(target.flushDocument.mock.invocationCallOrder[0]!).toBeLessThan(
        vi.mocked(documentVersionRepository.restoreVersion).mock.invocationCallOrder[0]!,
      );
      expect(documentVersionRepository.restoreVersion).toHaveBeenCalledWith(
        DOCUMENT_ID,
        2,
        undefined,
        ACTOR_ID,
      );
      // Nothing was restored: the session is left alone
      expect(target.documentContentReset).not.toHaveBeenCalled();
    } finally {
      unregister();
    }
  });
});

describe("DocumentVersionService.createAutoVersion", () => {
  it("replaces the automatic version under its fixed name and reports the outcome", async () => {
    vi.mocked(documentVersionRepository.replaceAutoVersion).mockResolvedValue({
      status: "UNCHANGED",
    });

    const status = await service.createAutoVersion(DOCUMENT_ID, proseMirror("before"));

    expect(status).toBe("UNCHANGED");
    expect(AUTO_VERSION_NAME).toBe("Before last editing session");
    expect(documentVersionRepository.replaceAutoVersion).toHaveBeenCalledWith(
      DOCUMENT_ID,
      proseMirror("before"),
      AUTO_VERSION_NAME,
    );
  });
});

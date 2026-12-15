import { beforeEach, describe, expect, it, vi } from "vitest";

import { NotFoundError, ConflictError } from "../../errors/app.error.js";
import { documentRepository } from "../documents/document.repository.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { documentContentRepository } from "../document-content/document-content.repository.js";
import { documentVersionRepository } from "./document-version.repository.js";
import { DocumentVersionService } from "./document-version.service.js";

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
    },
  );
});

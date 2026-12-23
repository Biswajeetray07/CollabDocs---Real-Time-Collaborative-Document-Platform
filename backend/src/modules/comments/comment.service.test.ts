import { describe, it, expect, vi, beforeEach } from "vitest";
import { CommentService } from "./comment.service.js";
import { commentRepository } from "./comment.repository.js";
import { documentRepository } from "../documents/document.repository.js";
import { documentAccessService } from "../document-access/document-access.service.js";
import { prisma } from "../../lib/prisma.js";
import {
  NotFoundError,
  ForbiddenError,
  BadRequestError,
} from "../../errors/app.error.js";
import { CommentTargetType, Prisma } from "../../generated/prisma/client.js";
import { encodeCommentCursor } from "./comment.pagination.js";

// ---------------------------------------------------------------------------
// Mock dependencies
// ---------------------------------------------------------------------------
// createComment runs in prisma.$transaction (DATA-08); the callback receives this fake client.
const fakeTx = { __fakeTx: true };

vi.mock("../../lib/prisma.js", () => {
  const client = { $transaction: vi.fn() };
  return { prisma: client, default: client };
});

vi.mock("./comment.repository.js", () => ({
  commentRepository: {
    create: vi.fn(),
    findPageByTarget: vi.fn(),
    findById: vi.fn(),
    update: vi.fn(),
    delete: vi.fn(),
    deleteByTarget: vi.fn(),
  },
}));

vi.mock("../documents/document.repository.js", () => ({
  documentRepository: {
    findByIdForMember: vi.fn(),
    lockByIdForMemberForKeyShare: vi.fn(),
  },
}));

vi.mock("../document-access/document-access.service.js", () => ({
  documentAccessService: {
    resolveDocumentAccess: vi.fn(),
  },
}));

const mockCommentRepo = vi.mocked(commentRepository);
const mockDocRepo = vi.mocked(documentRepository);
const mockDocAccessService = vi.mocked(documentAccessService);
const mockTransaction = vi.mocked(prisma.$transaction) as unknown as ReturnType<typeof vi.fn>;

// ---------------------------------------------------------------------------
// Test Fixtures
// ---------------------------------------------------------------------------
const WORKSPACE_ID = "ws-001";
const DOCUMENT_ID = "doc-001";
const AUTHOR_ID = "user-author";
const OTHER_USER_ID = "user-other";
const COMMENT_ID = "comment-001";

const NOW = new Date("2026-01-01T00:00:00Z");
const AUTHOR = { id: AUTHOR_ID, name: "Comment Author", email: "author@example.com" };

function makeCommentRecord(overrides?: Partial<any>) {
  return {
    id: COMMENT_ID,
    content: "Test comment content",
    authorId: AUTHOR_ID,
    author: AUTHOR,
    targetType: CommentTargetType.DOCUMENT,
    targetId: DOCUMENT_ID,
    anchor: null,
    quote: null,
    parentId: null,
    resolvedAt: null,
    resolvedById: null,
    resolvedBy: null,
    editedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeDocumentRecord(overrides?: Partial<any>) {
  return {
    id: DOCUMENT_ID,
    workspaceId: WORKSPACE_ID,
    folderId: null,
    name: "Test Document",
    type: "DOCUMENT" as const,
    createdById: AUTHOR_ID,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

/** REL-03: what Prisma raises when the row vanished between the lookup and the write. */
function recordNotFoundError() {
  return new Prisma.PrismaClientKnownRequestError("No record was found for an update.", {
    code: "P2025",
    clientVersion: "7.10.0",
  });
}

/** Errors that must pass through the service unchanged. */
const UNRELATED_ERRORS = [
  ["another Prisma error", () =>
    new Prisma.PrismaClientKnownRequestError("Foreign key constraint violated", {
      code: "P2003",
      clientVersion: "7.10.0",
    })],
  ["a plain error", () => new Error("connection lost")],
] as const;

/** Arranges a successful lookup and authorization for the comment's author. */
function arrangeAuthorizedAuthor() {
  mockCommentRepo.findById.mockResolvedValueOnce(makeCommentRecord({ authorId: AUTHOR_ID }));
  mockDocRepo.findByIdForMember.mockResolvedValueOnce(makeDocumentRecord());
  mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(makeResolvedAccess(true, true));
}

function makeResolvedAccess(canComment = true, canRead = true) {
  return {
    userId: AUTHOR_ID,
    workspaceRole: "EDITOR" as const,
    documentRole: null,
    effectiveAccess: "EDITOR" as const,
    accessSource: "WORKSPACE" as const,
    canRead,
    canComment,
    canEdit: canComment,
    canManageAccess: false,
    canShare: canComment,
    canRename: canComment,
    canMove: canComment,
    canDelete: canComment,
    isOverridden: false,
  };
}

describe("CommentService", () => {
  let service: CommentService;

  beforeEach(() => {
    vi.resetAllMocks();
    mockTransaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
      callback(fakeTx),
    );
    service = new CommentService();
  });

  // =========================================================================
  // createComment
  // =========================================================================
  describe("createComment()", () => {
    const lockedDocument = { id: DOCUMENT_ID, workspaceId: WORKSPACE_ID };

    it("successfully creates and returns a comment when actor has canComment permission", async () => {
      mockDocRepo.lockByIdForMemberForKeyShare.mockResolvedValueOnce(lockedDocument);
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(true, true),
      );
      const createdRecord = makeCommentRecord({ content: "Fresh comment" });
      mockCommentRepo.create.mockResolvedValueOnce(createdRecord);

      const result = await service.createComment(AUTHOR_ID, {
        content: "Fresh comment",
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
      });

      expect(mockDocRepo.lockByIdForMemberForKeyShare).toHaveBeenCalledWith(
        DOCUMENT_ID,
        AUTHOR_ID,
        fakeTx,
      );
      expect(mockDocAccessService.resolveDocumentAccess).toHaveBeenCalledWith(
        WORKSPACE_ID,
        DOCUMENT_ID,
        AUTHOR_ID,
        fakeTx,
      );
      expect(mockCommentRepo.create).toHaveBeenCalledWith(
        {
          content: "Fresh comment",
          authorId: AUTHOR_ID,
          targetType: "DOCUMENT",
          targetId: DOCUMENT_ID,
        },
        fakeTx,
      );
      // The unlocked lookup is no longer used for creation
      expect(mockDocRepo.findByIdForMember).not.toHaveBeenCalled();
      expect(result).toEqual({
        id: COMMENT_ID,
        content: "Fresh comment",
        authorId: AUTHOR_ID,
        author: AUTHOR,
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
        anchor: null,
        quote: null,
        parentId: null,
        resolvedAt: null,
        resolvedBy: null,
        editedAt: null,
        createdAt: NOW,
        updatedAt: NOW,
      });
    });

    it("runs inside one transaction with the 10s budget, locking the document before authorization and insert (DATA-08)", async () => {
      mockDocRepo.lockByIdForMemberForKeyShare.mockResolvedValueOnce(lockedDocument);
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(true, true),
      );
      mockCommentRepo.create.mockResolvedValueOnce(makeCommentRecord());

      await service.createComment(AUTHOR_ID, {
        content: "Ordered",
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
      });

      expect(mockTransaction).toHaveBeenCalledTimes(1);
      expect(mockTransaction).toHaveBeenCalledWith(expect.any(Function), {
        maxWait: 10000,
        timeout: 10000,
      });
      const lockOrder = mockDocRepo.lockByIdForMemberForKeyShare.mock.invocationCallOrder[0]!;
      const accessOrder = mockDocAccessService.resolveDocumentAccess.mock.invocationCallOrder[0]!;
      const insertOrder = mockCommentRepo.create.mock.invocationCallOrder[0]!;
      expect(lockOrder).toBeLessThan(accessOrder);
      expect(accessOrder).toBeLessThan(insertOrder);
    });

    it("propagates an insert failure from inside the transaction (so it rolls back)", async () => {
      mockDocRepo.lockByIdForMemberForKeyShare.mockResolvedValueOnce(lockedDocument);
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(true, true),
      );
      const failure = new Error("insert failed");
      mockCommentRepo.create.mockRejectedValueOnce(failure);

      await expect(
        service.createComment(AUTHOR_ID, {
          content: "Will fail",
          targetType: "DOCUMENT",
          targetId: DOCUMENT_ID,
        }),
      ).rejects.toBe(failure);
    });

    it("throws NotFoundError when target document does not exist", async () => {
      mockDocRepo.lockByIdForMemberForKeyShare.mockResolvedValueOnce(null);

      await expect(
        service.createComment(AUTHOR_ID, {
          content: "Hello",
          targetType: "DOCUMENT",
          targetId: "nonexistent-doc",
        }),
      ).rejects.toThrow(NotFoundError);

      expect(mockDocAccessService.resolveDocumentAccess).not.toHaveBeenCalled();
      expect(mockCommentRepo.create).not.toHaveBeenCalled();
    });

    it("throws ForbiddenError when user has view-only access (canComment: false)", async () => {
      mockDocRepo.lockByIdForMemberForKeyShare.mockResolvedValueOnce(lockedDocument);
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(false, true), // canComment: false
      );

      const promise = service.createComment(AUTHOR_ID, {
        content: "Comment attempt",
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
      });

      await expect(promise).rejects.toThrow(ForbiddenError);
      await expect(promise).rejects.toThrow(
        "You do not have permission to comment on this document",
      );

      expect(mockCommentRepo.create).not.toHaveBeenCalled();
    });

    it("a non-member gets exactly 404 Document not found, identical to a nonexistent document (SEC-08)", async () => {
      // The membership-scoped lock returns null for a document the actor cannot see
      mockDocRepo.lockByIdForMemberForKeyShare.mockResolvedValueOnce(null);

      const promise = service.createComment(AUTHOR_ID, {
        content: "Comment attempt",
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
      });
      await expect(promise).rejects.toBeInstanceOf(NotFoundError);
      await expect(promise).rejects.toThrow("Document not found");

      expect(mockDocRepo.lockByIdForMemberForKeyShare).toHaveBeenCalledWith(
        DOCUMENT_ID,
        AUTHOR_ID,
        fakeTx,
      );
      expect(mockDocAccessService.resolveDocumentAccess).not.toHaveBeenCalled();
      expect(mockCommentRepo.create).not.toHaveBeenCalled();
    });

    it("throws BadRequestError for unsupported targetType without opening a transaction", async () => {
      await expect(
        service.createComment(AUTHOR_ID, {
          content: "Comment",
          targetType: "FOLDER" as any,
          targetId: "folder-123",
        }),
      ).rejects.toThrow(BadRequestError);

      expect(mockTransaction).not.toHaveBeenCalled();
      expect(mockDocRepo.lockByIdForMemberForKeyShare).not.toHaveBeenCalled();
      expect(mockCommentRepo.create).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // getComments
  // =========================================================================
  describe("getComments()", () => {
    const CURSOR_POSITION = {
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      id: "11111111-1111-4111-8111-111111111111",
    };

    function allowRead() {
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(makeDocumentRecord());
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(true, true),
      );
    }

    it("returns a page of comments when user has canRead permission", async () => {
      allowRead();
      const comments = [
        makeCommentRecord({ id: "c-2", content: "Second" }),
        makeCommentRecord({ id: "c-1", content: "First" }),
      ];
      mockCommentRepo.findPageByTarget.mockResolvedValueOnce({
        items: comments,
        hasMore: false,
        nextCursor: null,
      });

      const result = await service.getComments(AUTHOR_ID, {
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
      });

      expect(mockDocRepo.findByIdForMember).toHaveBeenCalledWith(DOCUMENT_ID, AUTHOR_ID);
      expect(mockDocAccessService.resolveDocumentAccess).toHaveBeenCalledWith(
        WORKSPACE_ID,
        DOCUMENT_ID,
        AUTHOR_ID,
      );
      // No limit or cursor: the repository applies its default page size
      expect(mockCommentRepo.findPageByTarget).toHaveBeenCalledWith("DOCUMENT", DOCUMENT_ID, {
        limit: undefined,
        cursor: null,
      });
      expect(result.items.map((c) => c.id)).toEqual(["c-2", "c-1"]);
      // Each comment names its author, so clients need no member lookup
      expect(result.items.map((c) => c.author)).toEqual([AUTHOR, AUTHOR]);
      expect(result.hasMore).toBe(false);
      expect(result.nextCursor).toBeNull();
    });

    it("returns an empty page when target document has no comments", async () => {
      allowRead();
      mockCommentRepo.findPageByTarget.mockResolvedValueOnce({
        items: [],
        hasMore: false,
        nextCursor: null,
      });

      const result = await service.getComments(AUTHOR_ID, {
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
      });

      expect(result).toEqual({ items: [], hasMore: false, nextCursor: null });
    });

    it("decodes the cursor and forwards limit and cursor to the repository (API-03C)", async () => {
      allowRead();
      mockCommentRepo.findPageByTarget.mockResolvedValueOnce({
        items: [],
        hasMore: false,
        nextCursor: null,
      });

      await service.getComments(AUTHOR_ID, {
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
        limit: 5,
        cursor: encodeCommentCursor(CURSOR_POSITION),
      });

      expect(mockCommentRepo.findPageByTarget).toHaveBeenCalledWith("DOCUMENT", DOCUMENT_ID, {
        limit: 5,
        cursor: CURSOR_POSITION,
      });
    });

    it("encodes the repository's next position as an opaque nextCursor (API-03C)", async () => {
      allowRead();
      mockCommentRepo.findPageByTarget.mockResolvedValueOnce({
        items: [makeCommentRecord()],
        hasMore: true,
        nextCursor: CURSOR_POSITION,
      });

      const result = await service.getComments(AUTHOR_ID, {
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
        limit: 1,
      });

      expect(result.hasMore).toBe(true);
      expect(result.nextCursor).toBe(encodeCommentCursor(CURSOR_POSITION));
      expect(result.items).toHaveLength(1);
    });

    it("rejects a malformed cursor with 400 before any database access (API-03C)", async () => {
      const promise = service.getComments(AUTHOR_ID, {
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
        cursor: "not-a-valid-cursor!",
      });

      await expect(promise).rejects.toBeInstanceOf(BadRequestError);
      await expect(promise).rejects.toThrow("Invalid pagination cursor");
      expect(mockDocRepo.findByIdForMember).not.toHaveBeenCalled();
      expect(mockCommentRepo.findPageByTarget).not.toHaveBeenCalled();
    });

    it("throws NotFoundError when document does not exist", async () => {
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(null);

      await expect(
        service.getComments(AUTHOR_ID, {
          targetType: "DOCUMENT",
          targetId: "nonexistent",
        }),
      ).rejects.toThrow(NotFoundError);

      expect(mockCommentRepo.findPageByTarget).not.toHaveBeenCalled();
    });

    it("a non-member gets exactly 404 Document not found when listing (SEC-08)", async () => {
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(null);

      const promise = service.getComments(OTHER_USER_ID, {
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
      });
      await expect(promise).rejects.toBeInstanceOf(NotFoundError);
      await expect(promise).rejects.toThrow("Document not found");

      expect(mockDocRepo.findByIdForMember).toHaveBeenCalledWith(DOCUMENT_ID, OTHER_USER_ID);
      expect(mockDocAccessService.resolveDocumentAccess).not.toHaveBeenCalled();
      expect(mockCommentRepo.findPageByTarget).not.toHaveBeenCalled();
    });

    it("throws ForbiddenError when user does not have canRead permission", async () => {
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(makeDocumentRecord());
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(false, false), // canRead: false
      );

      const promise = service.getComments(AUTHOR_ID, {
        targetType: "DOCUMENT",
        targetId: DOCUMENT_ID,
      });

      await expect(promise).rejects.toThrow(ForbiddenError);
      await expect(promise).rejects.toThrow(
        "You do not have permission to view this document",
      );

      expect(mockCommentRepo.findPageByTarget).not.toHaveBeenCalled();
    });

    it("throws BadRequestError for unsupported targetType in query", async () => {
      await expect(
        service.getComments(AUTHOR_ID, {
          targetType: "PAGE" as any,
          targetId: "page-1",
        }),
      ).rejects.toThrow(BadRequestError);

      expect(mockDocRepo.findByIdForMember).not.toHaveBeenCalled();
      expect(mockCommentRepo.findPageByTarget).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // updateComment
  // =========================================================================
  describe("updateComment()", () => {
    it("successfully updates comment when caller is the author and retains canComment permission", async () => {
      const existing = makeCommentRecord({ content: "Old text" });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(makeDocumentRecord());
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(true, true),
      );
      const updated = makeCommentRecord({ content: "Updated text" });
      mockCommentRepo.update.mockResolvedValueOnce(updated);

      const result = await service.updateComment(COMMENT_ID, AUTHOR_ID, {
        content: "Updated text",
      });

      expect(mockCommentRepo.findById).toHaveBeenCalledWith(COMMENT_ID);
      expect(mockDocRepo.findByIdForMember).toHaveBeenCalledWith(DOCUMENT_ID, AUTHOR_ID);
      expect(mockDocAccessService.resolveDocumentAccess).toHaveBeenCalledWith(
        WORKSPACE_ID,
        DOCUMENT_ID,
        AUTHOR_ID,
      );
      expect(mockCommentRepo.update).toHaveBeenCalledWith(
        COMMENT_ID,
        "Updated text",
      );
      expect(result.content).toBe("Updated text");
      expect(result.author).toEqual(AUTHOR);
    });

    it("throws NotFoundError when comment does not exist", async () => {
      mockCommentRepo.findById.mockResolvedValueOnce(null);

      await expect(
        service.updateComment("missing-id", AUTHOR_ID, { content: "New" }),
      ).rejects.toThrow(NotFoundError);

      expect(mockCommentRepo.update).not.toHaveBeenCalled();
    });

    it("throws ForbiddenError when a workspace member is NOT the author of the comment", async () => {
      const existing = makeCommentRecord({ authorId: AUTHOR_ID });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(makeDocumentRecord()); // caller is a member

      const promise = service.updateComment(COMMENT_ID, OTHER_USER_ID, {
        content: "Hijack",
      });

      await expect(promise).rejects.toThrow(ForbiddenError);
      await expect(promise).rejects.toThrow(
        "You do not have permission to edit this comment",
      );

      // Membership is checked first; authorship rejects before the capability check or any write
      expect(mockDocRepo.findByIdForMember).toHaveBeenCalledWith(DOCUMENT_ID, OTHER_USER_ID);
      expect(mockDocAccessService.resolveDocumentAccess).not.toHaveBeenCalled();
      expect(mockCommentRepo.update).not.toHaveBeenCalled();
    });

    it("a non-member gets exactly 404 Comment not found, identical to a nonexistent comment (SEC-08)", async () => {
      mockCommentRepo.findById.mockResolvedValueOnce(null);
      const missing = await service
        .updateComment("missing-id", OTHER_USER_ID, { content: "New" })
        .catch((error: unknown) => error);

      mockCommentRepo.findById.mockResolvedValueOnce(makeCommentRecord({ authorId: AUTHOR_ID }));
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(null); // caller is not a member
      const existing = await service
        .updateComment(COMMENT_ID, OTHER_USER_ID, { content: "Hijack" })
        .catch((error: unknown) => error);

      expect(existing).toBeInstanceOf(NotFoundError);
      expect(missing).toBeInstanceOf(NotFoundError);
      expect((existing as NotFoundError).message).toBe("Comment not found");
      expect((existing as NotFoundError).message).toBe((missing as NotFoundError).message);
      expect(mockDocAccessService.resolveDocumentAccess).not.toHaveBeenCalled();
      expect(mockCommentRepo.update).not.toHaveBeenCalled();
    });

    it("throws 404 Comment not found when the parent document was deleted", async () => {
      const existing = makeCommentRecord({ authorId: AUTHOR_ID });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(null);

      await expect(
        service.updateComment(COMMENT_ID, AUTHOR_ID, { content: "New text" }),
      ).rejects.toThrow("Comment not found");

      expect(mockCommentRepo.update).not.toHaveBeenCalled();
    });

    it("throws ForbiddenError when author's access has been downgraded to VIEWER (canComment: false)", async () => {
      const existing = makeCommentRecord({ authorId: AUTHOR_ID });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(makeDocumentRecord());
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(false, true), // downgraded to VIEWER
      );

      const promise = service.updateComment(COMMENT_ID, AUTHOR_ID, {
        content: "New text",
      });

      await expect(promise).rejects.toThrow(ForbiddenError);
      await expect(promise).rejects.toThrow(
        "You do not have permission to comment on this document",
      );

      // Verify comment in database remains untouched
      expect(mockCommentRepo.update).not.toHaveBeenCalled();
    });

    it("throws BadRequestError for unsupported targetType on existing comment", async () => {
      const existing = makeCommentRecord({
        authorId: AUTHOR_ID,
        targetType: "UNSUPPORTED" as any,
      });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);

      await expect(
        service.updateComment(COMMENT_ID, AUTHOR_ID, { content: "New" }),
      ).rejects.toThrow(BadRequestError);

      expect(mockCommentRepo.update).not.toHaveBeenCalled();
    });

    it("maps P2025 (comment removed after the lookup) to 404 Comment not found (REL-03)", async () => {
      arrangeAuthorizedAuthor();
      mockCommentRepo.update.mockRejectedValueOnce(recordNotFoundError());

      const promise = service.updateComment(COMMENT_ID, AUTHOR_ID, { content: "New text" });

      await expect(promise).rejects.toBeInstanceOf(NotFoundError);
      await expect(promise).rejects.toThrow("Comment not found");
      expect(mockCommentRepo.update).toHaveBeenCalledWith(COMMENT_ID, "New text");
    });

    it.each(UNRELATED_ERRORS)("rethrows %s from the update unchanged (REL-03)", async (_label, makeError) => {
      const error = makeError();
      arrangeAuthorizedAuthor();
      mockCommentRepo.update.mockRejectedValueOnce(error);

      await expect(
        service.updateComment(COMMENT_ID, AUTHOR_ID, { content: "New text" }),
      ).rejects.toBe(error);
    });
  });

  // =========================================================================
  // deleteComment
  // =========================================================================
  describe("deleteComment()", () => {
    it("successfully deletes comment when caller is the author and has canComment permission", async () => {
      const existing = makeCommentRecord({ authorId: AUTHOR_ID });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(makeDocumentRecord());
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(true, true),
      );
      mockCommentRepo.delete.mockResolvedValueOnce(existing);

      const result = await service.deleteComment(COMMENT_ID, AUTHOR_ID);

      expect(mockCommentRepo.findById).toHaveBeenCalledWith(COMMENT_ID);
      expect(mockDocRepo.findByIdForMember).toHaveBeenCalledWith(DOCUMENT_ID, AUTHOR_ID);
      expect(mockDocAccessService.resolveDocumentAccess).toHaveBeenCalledWith(
        WORKSPACE_ID,
        DOCUMENT_ID,
        AUTHOR_ID,
      );
      expect(mockCommentRepo.delete).toHaveBeenCalledWith(COMMENT_ID);
      expect(result).toEqual({ message: "Comment deleted successfully" });
    });

    it("throws NotFoundError when comment does not exist", async () => {
      mockCommentRepo.findById.mockResolvedValueOnce(null);

      await expect(
        service.deleteComment("nonexistent", AUTHOR_ID),
      ).rejects.toThrow(NotFoundError);

      expect(mockCommentRepo.delete).not.toHaveBeenCalled();
    });

    it("throws ForbiddenError when a workspace member is NOT the author of the comment", async () => {
      const existing = makeCommentRecord({ authorId: AUTHOR_ID });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(makeDocumentRecord()); // caller is a member
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(true, true), // may comment, but is not an owner or admin
      );

      const promise = service.deleteComment(COMMENT_ID, OTHER_USER_ID);

      await expect(promise).rejects.toThrow(ForbiddenError);
      await expect(promise).rejects.toThrow(
        "You do not have permission to delete this comment",
      );

      // Verify deletion was NOT attempted
      expect(mockCommentRepo.delete).not.toHaveBeenCalled();
    });

    it("lets a workspace owner or admin delete someone else's comment", async () => {
      const existing = makeCommentRecord({ authorId: AUTHOR_ID });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(makeDocumentRecord());
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce({
        ...makeResolvedAccess(true, true),
        userId: OTHER_USER_ID,
        workspaceRole: "ADMIN",
        effectiveAccess: "ADMINISTRATOR",
        canManageAccess: true,
      });
      mockCommentRepo.delete.mockResolvedValueOnce(existing);

      await service.deleteComment(COMMENT_ID, OTHER_USER_ID);

      expect(mockCommentRepo.delete).toHaveBeenCalledWith(COMMENT_ID);
    });

    it("a non-member gets exactly 404 Comment not found, identical to a nonexistent comment (SEC-08)", async () => {
      mockCommentRepo.findById.mockResolvedValueOnce(null);
      const missing = await service.deleteComment("missing-id", OTHER_USER_ID).catch((error: unknown) => error);

      mockCommentRepo.findById.mockResolvedValueOnce(makeCommentRecord({ authorId: AUTHOR_ID }));
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(null); // caller is not a member
      const existing = await service.deleteComment(COMMENT_ID, OTHER_USER_ID).catch((error: unknown) => error);

      expect(existing).toBeInstanceOf(NotFoundError);
      expect(missing).toBeInstanceOf(NotFoundError);
      expect((existing as NotFoundError).message).toBe("Comment not found");
      expect((existing as NotFoundError).message).toBe((missing as NotFoundError).message);
      expect(mockDocAccessService.resolveDocumentAccess).not.toHaveBeenCalled();
      expect(mockCommentRepo.delete).not.toHaveBeenCalled();
    });

    it("an author who is no longer a member gets 404 Comment not found", async () => {
      mockCommentRepo.findById.mockResolvedValueOnce(makeCommentRecord({ authorId: AUTHOR_ID }));
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(null);

      await expect(service.deleteComment(COMMENT_ID, AUTHOR_ID)).rejects.toThrow("Comment not found");
      expect(mockCommentRepo.delete).not.toHaveBeenCalled();
    });

    it("throws 404 Comment not found when the parent document has been removed", async () => {
      const existing = makeCommentRecord({ authorId: AUTHOR_ID });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(null);

      await expect(
        service.deleteComment(COMMENT_ID, AUTHOR_ID),
      ).rejects.toThrow("Comment not found");

      expect(mockCommentRepo.delete).not.toHaveBeenCalled();
    });

    it("throws ForbiddenError when author has lost comment privileges (demoted to VIEWER)", async () => {
      const existing = makeCommentRecord({ authorId: AUTHOR_ID });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);
      mockDocRepo.findByIdForMember.mockResolvedValueOnce(makeDocumentRecord());
      mockDocAccessService.resolveDocumentAccess.mockResolvedValueOnce(
        makeResolvedAccess(false, true), // canComment: false
      );

      const promise = service.deleteComment(COMMENT_ID, AUTHOR_ID);

      await expect(promise).rejects.toThrow(ForbiddenError);
      await expect(promise).rejects.toThrow(
        "You do not have permission to comment on this document",
      );

      // Verify comment was NOT deleted
      expect(mockCommentRepo.delete).not.toHaveBeenCalled();
    });

    it("throws BadRequestError for unsupported targetType on comment", async () => {
      const existing = makeCommentRecord({
        authorId: AUTHOR_ID,
        targetType: "UNKNOWN" as any,
      });
      mockCommentRepo.findById.mockResolvedValueOnce(existing);

      await expect(
        service.deleteComment(COMMENT_ID, AUTHOR_ID),
      ).rejects.toThrow(BadRequestError);

      expect(mockCommentRepo.delete).not.toHaveBeenCalled();
    });

    it("maps P2025 (comment already deleted concurrently) to 404 Comment not found (REL-03)", async () => {
      arrangeAuthorizedAuthor();
      mockCommentRepo.delete.mockRejectedValueOnce(recordNotFoundError());

      const promise = service.deleteComment(COMMENT_ID, AUTHOR_ID);

      await expect(promise).rejects.toBeInstanceOf(NotFoundError);
      await expect(promise).rejects.toThrow("Comment not found");
      expect(mockCommentRepo.delete).toHaveBeenCalledWith(COMMENT_ID);
    });

    it.each(UNRELATED_ERRORS)("rethrows %s from the delete unchanged (REL-03)", async (_label, makeError) => {
      const error = makeError();
      arrangeAuthorizedAuthor();
      mockCommentRepo.delete.mockRejectedValueOnce(error);

      await expect(service.deleteComment(COMMENT_ID, AUTHOR_ID)).rejects.toBe(error);
    });
  });
});


import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { commentService } from "./comment.service.js";
import { commentRepository } from "./comment.repository.js";
import { documentService } from "../documents/document.service.js";
import {
  WorkspaceRole,
  DocumentRole,
  CommentTargetType,
} from "../../generated/prisma/client.js";
import {
  NotFoundError,
  ForbiddenError,
  BadRequestError,
} from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// Integration tests — Real PostgreSQL via app's Prisma client
// ---------------------------------------------------------------------------
// These tests execute against the live database without mocking Prisma,
// proving persistence, query ordering, tenant isolation, authorization,
// access revocation, and schema cascade behaviors.
// ---------------------------------------------------------------------------

// Unique test-run identifier to prevent fixture collisions during parallel runs
const RUN_ID = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const TEST_PREFIX = `integ-comment-${RUN_ID}-`;

const OWNER_EMAIL = `${TEST_PREFIX}owner@test.local`;
const EDITOR_EMAIL = `${TEST_PREFIX}editor@test.local`;
const VIEWER_EMAIL = `${TEST_PREFIX}viewer@test.local`;
const COMMENTER_EMAIL = `${TEST_PREFIX}commenter@test.local`;
const OUTSIDER_EMAIL = `${TEST_PREFIX}outsider@test.local`;
const DOWNGRADED_EMAIL = `${TEST_PREFIX}downgraded@test.local`;
const READ_REVOKED_EMAIL = `${TEST_PREFIX}read-revoked@test.local`;
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

let ownerUserId: string;
let editorUserId: string;
let viewerUserId: string;
let commenterUserId: string;
let outsiderUserId: string;
let downgradedUserId: string;
let readRevokedUserId: string;

let workspaceAId: string;
let workspaceBId: string;

let docA1Id: string;
let docA2Id: string;
let docB1Id: string;
let listDocId: string;
let tieBreakDocId: string;
let isoDoc1Id: string;
let isoDoc2Id: string;
let readRevokeDocId: string;

let downgradedCommentId: string;

const trackedDocIds: string[] = [];
const trackedUserIds: string[] = [];

// Helper to delay for distinct timestamps
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Helper to evaluate a rejected promise only once and inspect the error directly.
 * Verifies both the expected error class and optional message.
 */
async function expectRejection<T extends Error>(
  operation: Promise<unknown>,
  expectedClass: new (...args: any[]) => T,
  expectedMessage?: string,
): Promise<T> {
  let thrownError: unknown;
  try {
    await operation;
  } catch (err) {
    thrownError = err;
  }
  if (!thrownError) {
    expect.fail("Expected operation to throw, but it resolved successfully");
  }
  expect(thrownError).toBeInstanceOf(expectedClass);
  if (expectedMessage !== undefined) {
    expect((thrownError as Error).message).toBe(expectedMessage);
  }
  return thrownError as T;
}

/**
 * Reliable cleanup routine scoped exclusively to the current test run's unique TEST_PREFIX
 * and tracked IDs. Cleans up comments, documents, workspaces, and users.
 * Does not swallow errors.
 */
async function cleanupTestData(): Promise<void> {
  // 1. Find all document IDs whose names start with this run's TEST_PREFIX
  const prefixDocs = await prisma.document.findMany({
    where: { name: { startsWith: TEST_PREFIX } },
    select: { id: true },
  });
  const prefixDocIds = prefixDocs.map((d) => d.id);

  // 2. Combine those IDs with trackedDocIds
  const allDocIds = Array.from(new Set([...trackedDocIds, ...prefixDocIds]));

  // 3. Delete comments associated with all collected document IDs
  if (allDocIds.length > 0) {
    await prisma.comment.deleteMany({
      where: { targetId: { in: allDocIds } },
    });
  }

  // 4. Delete the test documents
  if (allDocIds.length > 0) {
    await prisma.document.deleteMany({
      where: { id: { in: allDocIds } },
    });
  }
  await prisma.document.deleteMany({
    where: { name: { startsWith: TEST_PREFIX } },
  });

  // 5. Delete test workspaces (cascades memberships and document access)
  await prisma.workspace.deleteMany({
    where: { name: { startsWith: TEST_PREFIX } },
  });

  // 6. Delete test users (combining trackedUserIds and TEST_PREFIX users)
  const prefixUsers = await prisma.user.findMany({
    where: { email: { startsWith: TEST_PREFIX } },
    select: { id: true },
  });
  const allUserIds = Array.from(
    new Set([...trackedUserIds, ...prefixUsers.map((u) => u.id)]),
  );
  if (allUserIds.length > 0) {
    await prisma.user.deleteMany({
      where: { id: { in: allUserIds } },
    });
  }
}

beforeAll(async () => {
  // Safety check: ensure target is a verified development/test database
  assertTestDatabaseSafety();

  // Clean up any existing fixtures for this run's prefix
  await cleanupTestData();

  try {
    // 1. Create test users
    const owner = await prisma.user.create({
      data: {
        email: OWNER_EMAIL,
        name: "Comment Test Owner",
        passwordHash: PASSWORD_HASH,
      },
    });
    ownerUserId = owner.id;
    trackedUserIds.push(owner.id);

    const editor = await prisma.user.create({
      data: {
        email: EDITOR_EMAIL,
        name: "Comment Test Editor",
        passwordHash: PASSWORD_HASH,
      },
    });
    editorUserId = editor.id;
    trackedUserIds.push(editor.id);

    const viewer = await prisma.user.create({
      data: {
        email: VIEWER_EMAIL,
        name: "Comment Test Viewer",
        passwordHash: PASSWORD_HASH,
      },
    });
    viewerUserId = viewer.id;
    trackedUserIds.push(viewer.id);

    const commenter = await prisma.user.create({
      data: {
        email: COMMENTER_EMAIL,
        name: "Comment Test Commenter",
        passwordHash: PASSWORD_HASH,
      },
    });
    commenterUserId = commenter.id;
    trackedUserIds.push(commenter.id);

    const outsider = await prisma.user.create({
      data: {
        email: OUTSIDER_EMAIL,
        name: "Comment Test Outsider",
        passwordHash: PASSWORD_HASH,
      },
    });
    outsiderUserId = outsider.id;
    trackedUserIds.push(outsider.id);

    const downgraded = await prisma.user.create({
      data: {
        email: DOWNGRADED_EMAIL,
        name: "Comment Test Downgraded User",
        passwordHash: PASSWORD_HASH,
      },
    });
    downgradedUserId = downgraded.id;
    trackedUserIds.push(downgraded.id);

    const readRevoked = await prisma.user.create({
      data: {
        email: READ_REVOKED_EMAIL,
        name: "Comment Test Read Revoked User",
        passwordHash: PASSWORD_HASH,
      },
    });
    readRevokedUserId = readRevoked.id;
    trackedUserIds.push(readRevoked.id);

    // 2. Create test workspaces
    const wsA = await prisma.workspace.create({
      data: { name: `${TEST_PREFIX}workspace-A` },
    });
    workspaceAId = wsA.id;

    const wsB = await prisma.workspace.create({
      data: { name: `${TEST_PREFIX}workspace-B` },
    });
    workspaceBId = wsB.id;

    // 3. Establish workspace memberships
    await prisma.workspaceMembership.createMany({
      data: [
        { workspaceId: workspaceAId, userId: ownerUserId, role: WorkspaceRole.OWNER },
        { workspaceId: workspaceAId, userId: editorUserId, role: WorkspaceRole.EDITOR },
        { workspaceId: workspaceAId, userId: viewerUserId, role: WorkspaceRole.VIEWER },
        { workspaceId: workspaceAId, userId: commenterUserId, role: WorkspaceRole.VIEWER },
        { workspaceId: workspaceAId, userId: downgradedUserId, role: WorkspaceRole.VIEWER },
        { workspaceId: workspaceAId, userId: readRevokedUserId, role: WorkspaceRole.VIEWER },
        { workspaceId: workspaceBId, userId: ownerUserId, role: WorkspaceRole.OWNER },
      ],
    });

    // 4. Create documents
    const docA1 = await prisma.document.create({
      data: {
        workspaceId: workspaceAId,
        name: `${TEST_PREFIX}doc-A1`,
        createdById: ownerUserId,
      },
    });
    docA1Id = docA1.id;
    trackedDocIds.push(docA1.id);

    const docA2 = await prisma.document.create({
      data: {
        workspaceId: workspaceAId,
        name: `${TEST_PREFIX}doc-A2`,
        createdById: ownerUserId,
      },
    });
    docA2Id = docA2.id;
    trackedDocIds.push(docA2.id);

    const docB1 = await prisma.document.create({
      data: {
        workspaceId: workspaceBId,
        name: `${TEST_PREFIX}doc-B1`,
        createdById: ownerUserId,
      },
    });
    docB1Id = docB1.id;
    trackedDocIds.push(docB1.id);

    const listDoc = await prisma.document.create({
      data: {
        workspaceId: workspaceAId,
        name: `${TEST_PREFIX}list-doc`,
        createdById: ownerUserId,
      },
    });
    listDocId = listDoc.id;
    trackedDocIds.push(listDoc.id);

    const tieBreakDoc = await prisma.document.create({
      data: {
        workspaceId: workspaceAId,
        name: `${TEST_PREFIX}tie-break-doc`,
        createdById: ownerUserId,
      },
    });
    tieBreakDocId = tieBreakDoc.id;
    trackedDocIds.push(tieBreakDoc.id);

    const isoDoc1 = await prisma.document.create({
      data: {
        workspaceId: workspaceAId,
        name: `${TEST_PREFIX}iso-doc-1`,
        createdById: ownerUserId,
      },
    });
    isoDoc1Id = isoDoc1.id;
    trackedDocIds.push(isoDoc1.id);

    const isoDoc2 = await prisma.document.create({
      data: {
        workspaceId: workspaceAId,
        name: `${TEST_PREFIX}iso-doc-2`,
        createdById: ownerUserId,
      },
    });
    isoDoc2Id = isoDoc2.id;
    trackedDocIds.push(isoDoc2.id);

    const readRevokeDoc = await prisma.document.create({
      data: {
        workspaceId: workspaceAId,
        name: `${TEST_PREFIX}read-revoke-doc`,
        createdById: ownerUserId,
      },
    });
    readRevokeDocId = readRevokeDoc.id;
    trackedDocIds.push(readRevokeDoc.id);

    // 5. Grant document-level COMMENTER override to commenterUser on docA1 and listDoc
    await prisma.documentAccess.createMany({
      data: [
        {
          documentId: docA1Id,
          userId: commenterUserId,
          role: DocumentRole.COMMENTER,
        },
        {
          documentId: listDocId,
          userId: commenterUserId,
          role: DocumentRole.COMMENTER,
        },
      ],
    });

    // 6. Setup downgradedUser fixture: initial COMMENTER access, create comment, then downgrade to VIEWER
    const tempOverride = await prisma.documentAccess.create({
      data: {
        documentId: docA1Id,
        userId: downgradedUserId,
        role: DocumentRole.COMMENTER,
      },
    });

    const initComment = await commentService.createComment(downgradedUserId, {
      content: "Initial comment before downgrade",
      targetType: "DOCUMENT",
      targetId: docA1Id,
    });
    downgradedCommentId = initComment.id;

    // Downgrade to VIEWER
    await prisma.documentAccess.update({
      where: { id: tempOverride.id },
      data: { role: DocumentRole.VIEWER },
    });
  } catch (setupError) {
    try {
      await cleanupTestData();
    } catch (cleanupError) {
      console.error(
        "Secondary error: cleanupTestData failed after beforeAll setup failure:",
        cleanupError,
      );
    }
    throw setupError;
  }
}, 45_000);

afterAll(async () => {
  await cleanupTestData();
}, 45_000);

describe("Integration: Comment Module (PostgreSQL)", { timeout: 30_000 }, () => {
  // =========================================================================
  // 1. Create Operation
  // =========================================================================
  describe("Create Comment", () => {
    it("persists a new comment with correct content, author, target type, and target ID", async () => {
      const result = await commentService.createComment(editorUserId, {
        content: "Integration test comment on doc A1",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      // Verify returned DTO
      expect(result).toMatchObject({
        id: expect.any(String),
        content: "Integration test comment on doc A1",
        authorId: editorUserId,
        targetType: "DOCUMENT",
        targetId: docA1Id,
        createdAt: expect.any(Date),
        updatedAt: expect.any(Date),
      });

      // Verify PostgreSQL database state directly
      const dbRecord = await prisma.comment.findUnique({
        where: { id: result.id },
      });

      expect(dbRecord).not.null;
      expect(dbRecord?.id).toBe(result.id);
      expect(dbRecord?.content).toBe("Integration test comment on doc A1");
      expect(dbRecord?.authorId).toBe(editorUserId);
      expect(dbRecord?.targetType).toBe(CommentTargetType.DOCUMENT);
      expect(dbRecord?.targetId).toBe(docA1Id);
      expect(dbRecord?.createdAt).toBeInstanceOf(Date);
      expect(dbRecord?.updatedAt).toBeInstanceOf(Date);
    });

    it("allows workspace OWNER to create comments", async () => {
      const result = await commentService.createComment(ownerUserId, {
        content: "Owner feedback",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      expect(result.authorId).toBe(ownerUserId);
      const dbRecord = await prisma.comment.findUnique({ where: { id: result.id } });
      expect(dbRecord?.content).toBe("Owner feedback");
    });

    it("allows user with explicit COMMENTER document override to create comments", async () => {
      const result = await commentService.createComment(commenterUserId, {
        content: "Comment from overridden commenter",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      expect(result.authorId).toBe(commenterUserId);
      const dbRecord = await prisma.comment.findUnique({ where: { id: result.id } });
      expect(dbRecord?.content).toBe("Comment from overridden commenter");
    });
  });

  // =========================================================================
  // 2. List Operation
  // =========================================================================
  describe("List Comments", () => {
    it(
      "returns comments for the target document in descending createdAt and id order",
      async () => {
        // Create 3 comments with slight delays to guarantee distinct timestamps
        const c1 = await commentService.createComment(editorUserId, {
          content: "Comment 1 - oldest",
          targetType: "DOCUMENT",
          targetId: listDocId,
        });
        await delay(10);

        const c2 = await commentService.createComment(ownerUserId, {
          content: "Comment 2 - middle",
          targetType: "DOCUMENT",
          targetId: listDocId,
        });
        await delay(10);

        const c3 = await commentService.createComment(commenterUserId, {
          content: "Comment 3 - newest",
          targetType: "DOCUMENT",
          targetId: listDocId,
        });

        const { items: list } = await commentService.getComments(editorUserId, {
          targetType: "DOCUMENT",
          targetId: listDocId,
        });

        expect(list).toHaveLength(3);
        // Newest should be first
        expect(list[0].id).toBe(c3.id);
        expect(list[1].id).toBe(c2.id);
        expect(list[2].id).toBe(c1.id);

        // Verify descending timestamp order
        expect(list[0].createdAt.getTime()).toBeGreaterThanOrEqual(list[1].createdAt.getTime());
        expect(list[1].createdAt.getTime()).toBeGreaterThanOrEqual(list[2].createdAt.getTime());
      },
      45_000,
    );

    it("returns comments in descending ID order when createdAt timestamps are identical (tie-breaker)", async () => {
      const fixedTimestamp = new Date("2026-06-15T12:00:00.000Z");

      // Seed two comments directly with identical createdAt timestamps to test secondary sort
      const commentA = await prisma.comment.create({
        data: {
          content: "Tie-breaker comment Alpha",
          authorId: editorUserId,
          targetType: CommentTargetType.DOCUMENT,
          targetId: tieBreakDocId,
          createdAt: fixedTimestamp,
        },
      });

      const commentB = await prisma.comment.create({
        data: {
          content: "Tie-breaker comment Beta",
          authorId: editorUserId,
          targetType: CommentTargetType.DOCUMENT,
          targetId: tieBreakDocId,
          createdAt: fixedTimestamp,
        },
      });

      const { items: list } = await commentService.getComments(editorUserId, {
        targetType: "DOCUMENT",
        targetId: tieBreakDocId,
      });

      expect(list).toHaveLength(2);
      // Verify identical createdAt
      expect(list[0].createdAt.getTime()).toBe(list[1].createdAt.getTime());

      // Secondary order must be id: "desc"
      const expectedFirstId = commentA.id > commentB.id ? commentA.id : commentB.id;
      const expectedSecondId = commentA.id > commentB.id ? commentB.id : commentA.id;

      expect(list[0].id).toBe(expectedFirstId);
      expect(list[1].id).toBe(expectedSecondId);
    });

    it("returns empty array when target document has no comments", async () => {
      const { items: list } = await commentService.getComments(editorUserId, {
        targetType: "DOCUMENT",
        targetId: docA2Id,
      });

      expect(list).toEqual([]);
    });
  });

  // =========================================================================
  // 3. Update Operation
  // =========================================================================
  describe("Update Comment", () => {
    it("persists edited content and updates the timestamp in PostgreSQL", async () => {
      const comment = await commentService.createComment(editorUserId, {
        content: "Initial draft comment",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      // Wait 50ms to guarantee clock advances on PostgreSQL
      await delay(50);

      const updated = await commentService.updateComment(comment.id, editorUserId, {
        content: "Polished and revised comment text",
      });

      expect(updated.id).toBe(comment.id);
      expect(updated.content).toBe("Polished and revised comment text");

      // Verify direct database persistence and that updatedAt strictly advanced
      const dbRecord = await prisma.comment.findUnique({
        where: { id: comment.id },
      });

      expect(dbRecord?.content).toBe("Polished and revised comment text");
      expect(dbRecord?.updatedAt.getTime()).toBeGreaterThan(comment.updatedAt.getTime());
      expect(dbRecord?.createdAt.getTime()).toBe(comment.createdAt.getTime());
    });
  });

  // =========================================================================
  // 4. Delete Operation
  // =========================================================================
  describe("Delete Comment", () => {
    it("removes the intended comment from PostgreSQL", async () => {
      const comment = await commentService.createComment(editorUserId, {
        content: "Comment to be removed",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      // Verify exists initially
      const beforeDelete = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(beforeDelete).not.null;

      const result = await commentService.deleteComment(comment.id, editorUserId);
      expect(result).toEqual({ message: "Comment deleted successfully" });

      // Verify record is gone from PostgreSQL
      const afterDelete = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(afterDelete).toBeNull();
    });
  });

  // =========================================================================
  // 5. Validation and Errors
  // =========================================================================
  describe("Validation and Error Handling", () => {
    it("throws NotFoundError when creating a comment on a nonexistent document", async () => {
      const nonExistentDocId = "00000000-0000-0000-0000-000000000000";

      await expect(
        commentService.createComment(editorUserId, {
          content: "Orphan comment",
          targetType: "DOCUMENT",
          targetId: nonExistentDocId,
        }),
      ).rejects.toThrow(NotFoundError);

      // Verify no comment was created in the database
      const dbCount = await prisma.comment.count({
        where: { targetId: nonExistentDocId },
      });
      expect(dbCount).toBe(0);
    });

    it("throws NotFoundError when listing comments for a nonexistent document", async () => {
      const nonExistentDocId = "00000000-0000-0000-0000-000000000000";

      await expect(
        commentService.getComments(editorUserId, {
          targetType: "DOCUMENT",
          targetId: nonExistentDocId,
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when updating a nonexistent comment", async () => {
      await expect(
        commentService.updateComment(
          "00000000-0000-0000-0000-000000000000",
          editorUserId,
          { content: "New text" },
        ),
      ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when deleting a nonexistent comment", async () => {
      await expect(
        commentService.deleteComment(
          "00000000-0000-0000-0000-000000000000",
          editorUserId,
        ),
      ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when updating comment whose parent document was deleted", async () => {
      // Create temporary document and comment
      const tempDoc = await prisma.document.create({
        data: {
          workspaceId: workspaceAId,
          name: `${TEST_PREFIX}temp-doc-for-orphan-update`,
          createdById: ownerUserId,
        },
      });
      trackedDocIds.push(tempDoc.id);

      const comment = await commentService.createComment(editorUserId, {
        content: "Comment on doomed doc",
        targetType: "DOCUMENT",
        targetId: tempDoc.id,
      });

      // Delete parent document directly from PostgreSQL
      await prisma.document.delete({ where: { id: tempDoc.id } });

      // Attempt update
      await expect(
        commentService.updateComment(comment.id, editorUserId, {
          content: "Attempted edit after parent deleted",
        }),
      ).rejects.toThrow(NotFoundError);

      // Verify comment content in DB remains untouched
      const dbRecord = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(dbRecord?.content).toBe("Comment on doomed doc");
    });

    it("throws NotFoundError when deleting comment whose parent document was deleted", async () => {
      const tempDoc = await prisma.document.create({
        data: {
          workspaceId: workspaceAId,
          name: `${TEST_PREFIX}temp-doc-for-orphan-delete`,
          createdById: ownerUserId,
        },
      });
      trackedDocIds.push(tempDoc.id);

      const comment = await commentService.createComment(editorUserId, {
        content: "Comment on doomed doc 2",
        targetType: "DOCUMENT",
        targetId: tempDoc.id,
      });

      // Delete parent document directly from DB
      await prisma.document.delete({ where: { id: tempDoc.id } });

      // Attempt delete
      await expect(
        commentService.deleteComment(comment.id, editorUserId),
      ).rejects.toThrow(NotFoundError);

      // Verify comment still exists in DB
      const dbRecord = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(dbRecord).not.null;
    });

    it("throws BadRequestError for unsupported target types", async () => {
      await expect(
        commentService.createComment(editorUserId, {
          content: "Invalid target",
          targetType: "FOLDER" as any,
          targetId: "some-folder-id",
        }),
      ).rejects.toThrow(BadRequestError);

      await expect(
        commentService.getComments(editorUserId, {
          targetType: "FOLDER" as any,
          targetId: "some-folder-id",
        }),
      ).rejects.toThrow(BadRequestError);
    });
  });

  // =========================================================================
  // 6. Authorization & Comment Ownership
  // =========================================================================
  describe("Authorization & Comment Ownership", () => {
    it("throws ForbiddenError when workspace VIEWER attempts to create a comment without override", async () => {
      await expectRejection(
        commentService.createComment(viewerUserId, {
          content: "Unauthorized viewer comment attempt",
          targetType: "DOCUMENT",
          targetId: docA1Id,
        }),
        ForbiddenError,
        "You do not have permission to comment on this document",
      );

      // Verify database state: no comment was written
      const dbCount = await prisma.comment.count({
        where: {
          targetId: docA1Id,
          content: "Unauthorized viewer comment attempt",
        },
      });
      expect(dbCount).toBe(0);
    });

    it("throws NotFoundError when outsider (non-member) attempts to create a comment (anti-enumeration)", async () => {
      await expect(
        commentService.createComment(outsiderUserId, {
          content: "Outsider comment",
          targetType: "DOCUMENT",
          targetId: docA1Id,
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it("throws NotFoundError when outsider (non-member) attempts to list comments (anti-enumeration)", async () => {
      await expect(
        commentService.getComments(outsiderUserId, {
          targetType: "DOCUMENT",
          targetId: docA1Id,
        }),
      ).rejects.toThrow(NotFoundError);
    });

    it("allows workspace VIEWER to read comments when canRead permits access", async () => {
      const comment = await commentService.createComment(editorUserId, {
        content: "Viewer readable comment",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      // Viewer user has workspace role VIEWER (canRead: true)
      const { items: list } = await commentService.getComments(viewerUserId, {
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      expect(list.length).toBeGreaterThanOrEqual(1);
      const found = list.find((c) => c.id === comment.id);
      expect(found).toBeDefined();
      expect(found?.content).toBe("Viewer readable comment");
      expect(found?.authorId).toBe(editorUserId);
    });

    it("allows user with explicit document-level COMMENTER access to read comments", async () => {
      const comment = await commentService.createComment(editorUserId, {
        content: "Commenter readable comment",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      // commenterUserId has DocumentRole.COMMENTER override on docA1 (canRead: true, canComment: true)
      const { items: list } = await commentService.getComments(commenterUserId, {
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      expect(list.length).toBeGreaterThanOrEqual(1);
      const found = list.find((c) => c.id === comment.id);
      expect(found).toBeDefined();
      expect(found?.content).toBe("Commenter readable comment");
    });

    it("throws ForbiddenError when a non-author attempts to update a comment (even workspace OWNER)", async () => {
      const comment = await commentService.createComment(editorUserId, {
        content: "Original author text",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      // Workspace owner attempts to edit editor's comment
      await expectRejection(
        commentService.updateComment(comment.id, ownerUserId, {
          content: "Owner hijacking content",
        }),
        ForbiddenError,
        "You do not have permission to edit this comment",
      );

      // Verify comment content in DB was NOT modified
      const dbRecord = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(dbRecord?.content).toBe("Original author text");
    });

    it("throws ForbiddenError when a non-author attempts to delete a comment (even workspace OWNER)", async () => {
      const comment = await commentService.createComment(editorUserId, {
        content: "Author comment to preserve",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      // Workspace owner attempts to delete editor's comment
      await expectRejection(
        commentService.deleteComment(comment.id, ownerUserId),
        ForbiddenError,
        "You do not have permission to delete this comment",
      );

      // Verify comment was NOT deleted from PostgreSQL
      const dbRecord = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(dbRecord).not.null;
    });
  });

  // =========================================================================
  // 7. Access Revocation
  // =========================================================================
  describe("Access Revocation and Privilege Downgrades", () => {
    it("prevents creating comment when author's document access is downgraded to VIEWER", async () => {
      await expectRejection(
        commentService.createComment(downgradedUserId, {
          content: "Comment attempt after downgrade",
          targetType: "DOCUMENT",
          targetId: docA1Id,
        }),
        ForbiddenError,
        "You do not have permission to comment on this document",
      );
    });

    it("prevents updating comment when author's document access is downgraded to VIEWER", async () => {
      await expectRejection(
        commentService.updateComment(
          downgradedCommentId,
          downgradedUserId,
          { content: "Illegal edit attempt" },
        ),
        ForbiddenError,
        "You do not have permission to comment on this document",
      );

      // Verify database state: content unchanged
      const dbCheck = await prisma.comment.findUnique({
        where: { id: downgradedCommentId },
      });
      expect(dbCheck?.content).toBe("Initial comment before downgrade");
    });

    it("prevents deleting comment when author's document access is downgraded to VIEWER", async () => {
      await expectRejection(
        commentService.deleteComment(
          downgradedCommentId,
          downgradedUserId,
        ),
        ForbiddenError,
        "You do not have permission to comment on this document",
      );

      // Verify database state: record still exists
      const dbCheck = await prisma.comment.findUnique({
        where: { id: downgradedCommentId },
      });
      expect(dbCheck).not.null;
    });

    it("rejects retrieving comments when user's read access is revoked via membership removal", async () => {
      // 1. Initially readRevokedUser has membership in Workspace A and can read comments
      await prisma.comment.create({
        data: {
          content: "Pre-revocation readable comment",
          authorId: editorUserId,
          targetType: CommentTargetType.DOCUMENT,
          targetId: readRevokeDocId,
        },
      });

      const { items: listBefore } = await commentService.getComments(readRevokedUserId, {
        targetType: "DOCUMENT",
        targetId: readRevokeDocId,
      });
      expect(listBefore.length).toBeGreaterThanOrEqual(1);

      // 2. Revoke read access by removing membership from Workspace A
      await prisma.workspaceMembership.delete({
        where: {
          workspaceId_userId: {
            workspaceId: workspaceAId,
            userId: readRevokedUserId,
          },
        },
      });

      // 3. User attempts to retrieve comments -> rejected with anti-enumeration NotFoundError
      await expect(
        commentService.getComments(readRevokedUserId, {
          targetType: "DOCUMENT",
          targetId: readRevokeDocId,
        }),
      ).rejects.toThrow(NotFoundError);
    });
  });

  // =========================================================================
  // 8. Cross-Document and Cross-Workspace Isolation
  // =========================================================================
  describe("Cross-Document & Cross-Workspace Isolation", () => {
    it("ensures comments from one document are not returned for another", async () => {
      const cA1 = await commentService.createComment(editorUserId, {
        content: "Doc A1 Comment",
        targetType: "DOCUMENT",
        targetId: isoDoc1Id,
      });

      const cA2 = await commentService.createComment(editorUserId, {
        content: "Doc A2 Comment",
        targetType: "DOCUMENT",
        targetId: isoDoc2Id,
      });

      const { items: listDocA1 } = await commentService.getComments(editorUserId, {
        targetType: "DOCUMENT",
        targetId: isoDoc1Id,
      });

      const { items: listDocA2 } = await commentService.getComments(editorUserId, {
        targetType: "DOCUMENT",
        targetId: isoDoc2Id,
      });

      expect(listDocA1).toHaveLength(1);
      expect(listDocA1[0].id).toBe(cA1.id);
      expect(listDocA1[0].content).toBe("Doc A1 Comment");

      expect(listDocA2).toHaveLength(1);
      expect(listDocA2[0].id).toBe(cA2.id);
      expect(listDocA2[0].content).toBe("Doc A2 Comment");
    });

    it("ensures comments in Workspace A are isolated from Workspace B", async () => {
      const cA = await commentService.createComment(ownerUserId, {
        content: "Workspace A Doc comment",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      const cB = await commentService.createComment(ownerUserId, {
        content: "Workspace B Doc comment",
        targetType: "DOCUMENT",
        targetId: docB1Id,
      });

      const { items: listA } = await commentService.getComments(ownerUserId, {
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      const { items: listB } = await commentService.getComments(ownerUserId, {
        targetType: "DOCUMENT",
        targetId: docB1Id,
      });

      expect(listA.map((c) => c.id)).toContain(cA.id);
      expect(listA.map((c) => c.id)).not.toContain(cB.id);

      expect(listB.map((c) => c.id)).toContain(cB.id);
      expect(listB.map((c) => c.id)).not.toContain(cA.id);
    });

    it("rejects Workspace A editor attempting to list comments on Workspace B document with NotFoundError (anti-enumeration)", async () => {
      const bComment = await prisma.comment.create({
        data: {
          content: "Confidential Workspace B discussion",
          authorId: ownerUserId,
          targetType: CommentTargetType.DOCUMENT,
          targetId: docB1Id,
        },
      });

      // Editor is exclusively in Workspace A; attempts to view Workspace B document comments
      await expect(
        commentService.getComments(editorUserId, {
          targetType: "DOCUMENT",
          targetId: docB1Id,
        }),
      ).rejects.toThrow(NotFoundError);

      // Verify comments on Workspace B document are not deleted or corrupted
      const dbRecord = await prisma.comment.findUnique({
        where: { id: bComment.id },
      });
      expect(dbRecord).not.null;
      expect(dbRecord?.content).toBe("Confidential Workspace B discussion");
    });

    it("deleting a comment on one document does not affect comments on another document", async () => {
      const cA1 = await commentService.createComment(editorUserId, {
        content: "Doc A1 comment to delete",
        targetType: "DOCUMENT",
        targetId: isoDoc1Id,
      });

      const cA2 = await commentService.createComment(editorUserId, {
        content: "Doc A2 comment to preserve",
        targetType: "DOCUMENT",
        targetId: isoDoc2Id,
      });

      await commentService.deleteComment(cA1.id, editorUserId);

      // Verify cA1 is gone
      const dbA1 = await prisma.comment.findUnique({ where: { id: cA1.id } });
      expect(dbA1).toBeNull();

      // Verify cA2 is completely unaffected
      const dbA2 = await prisma.comment.findUnique({ where: { id: cA2.id } });
      expect(dbA2).not.null;
      expect(dbA2?.content).toBe("Doc A2 comment to preserve");
    });
  });

  // =========================================================================
  // 9. Persistence Across Database Reads
  // =========================================================================
  describe("Persistence Across Database Reads", () => {
    it("maintains data fidelity across raw Prisma, repository, and service queries", async () => {
      const created = await commentService.createComment(editorUserId, {
        content: "Cross-layer persistence verification comment",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      // 1. Raw Prisma read
      const rawDb = await prisma.comment.findUnique({
        where: { id: created.id },
      });
      expect(rawDb).not.null;
      expect(rawDb?.id).toBe(created.id);
      expect(rawDb?.content).toBe(created.content);
      expect(rawDb?.authorId).toBe(created.authorId);
      expect(rawDb?.targetType).toBe(created.targetType);
      expect(rawDb?.targetId).toBe(created.targetId);

      // 2. Repository read
      const repoDb = await commentRepository.findById(created.id);
      expect(repoDb).not.null;
      expect(repoDb?.id).toBe(created.id);
      expect(repoDb?.content).toBe(created.content);

      // 3. Service read
      const { items: serviceList } = await commentService.getComments(editorUserId, {
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });
      const foundInList = serviceList.find((c) => c.id === created.id);
      expect(foundInList).toBeDefined();
      expect(foundInList?.content).toBe(created.content);
    });
  });

  // =========================================================================
  // 10. Cascade Behavior
  // =========================================================================
  describe("Cascade Behavior", () => {
    it("deletes comments via PostgreSQL foreign key cascade when comment author (User) is deleted", async () => {
      // Create a disposable user
      const disposableUser = await prisma.user.create({
        data: {
          email: `${TEST_PREFIX}cascade-author-${Date.now()}@test.local`,
          name: "Disposable Author",
          passwordHash: PASSWORD_HASH,
        },
      });
      trackedUserIds.push(disposableUser.id);

      await prisma.workspaceMembership.create({
        data: {
          workspaceId: workspaceAId,
          userId: disposableUser.id,
          role: WorkspaceRole.EDITOR,
        },
      });

      const comment = await commentService.createComment(disposableUser.id, {
        content: "Comment by author to be deleted",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      // Verify comment exists
      const beforeUserDelete = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(beforeUserDelete).not.null;

      // Delete the user from PostgreSQL
      await prisma.user.delete({ where: { id: disposableUser.id } });

      // In schema: author User @relation(fields: [authorId], references: [id], onDelete: Cascade)
      // Verify PostgreSQL cascade deleted the comment
      const afterUserDelete = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(afterUserDelete).toBeNull();
    });

    it("cleans up comments via transactional cleanup when document is deleted through DocumentService", async () => {
      // Create fresh document for deletion test
      const docToDelete = await prisma.document.create({
        data: {
          workspaceId: workspaceAId,
          name: `${TEST_PREFIX}doc-to-delete-via-service`,
          createdById: ownerUserId,
        },
      });
      trackedDocIds.push(docToDelete.id);

      // Create 2 comments on this document
      await commentService.createComment(editorUserId, {
        content: "Doc to delete - comment 1",
        targetType: "DOCUMENT",
        targetId: docToDelete.id,
      });

      await commentService.createComment(editorUserId, {
        content: "Doc to delete - comment 2",
        targetType: "DOCUMENT",
        targetId: docToDelete.id,
      });

      // Also create a control comment on docA1
      const controlComment = await commentService.createComment(editorUserId, {
        content: "Control comment on doc A1",
        targetType: "DOCUMENT",
        targetId: docA1Id,
      });

      // Verify comments exist in DB
      expect(await prisma.comment.count({ where: { targetId: docToDelete.id } })).toBe(2);

      // Delete document via DocumentService (which runs delete in tx and deletes comments by target)
      const deleteResult = await documentService.deleteDocument(
        workspaceAId,
        ownerUserId,
        docToDelete.id,
      );
      expect(deleteResult).toEqual({ message: "Document deleted successfully" });

      // Verify document is gone
      const deletedDoc = await prisma.document.findUnique({
        where: { id: docToDelete.id },
      });
      expect(deletedDoc).toBeNull();

      // Verify associated comments were cleaned up
      const remainingComments = await prisma.comment.findMany({
        where: { targetId: docToDelete.id },
      });
      expect(remainingComments).toHaveLength(0);

      // Verify control comment on docA1 is untouched
      const dbControl = await prisma.comment.findUnique({
        where: { id: controlComment.id },
      });
      expect(dbControl).not.null;
    });

    it("demonstrates schema design: direct raw Prisma document delete leaves comments orphaned (no DB foreign key)", async () => {
      // In prisma/schema.prisma, Comment model has targetId: String with NO foreign key
      // relation to Document. This test documents this schema characteristic.
      const orphanDoc = await prisma.document.create({
        data: {
          workspaceId: workspaceAId,
          name: `${TEST_PREFIX}doc-for-orphan-schema-test`,
          createdById: ownerUserId,
        },
      });
      trackedDocIds.push(orphanDoc.id);

      const comment = await commentService.createComment(editorUserId, {
        content: "Comment on raw deleted document",
        targetType: "DOCUMENT",
        targetId: orphanDoc.id,
      });

      // Delete the document directly via raw Prisma (bypassing DocumentService)
      await prisma.document.delete({ where: { id: orphanDoc.id } });

      // Because Comment has no FK to Document in PostgreSQL schema, the comment still exists
      const orphanedComment = await prisma.comment.findUnique({
        where: { id: comment.id },
      });
      expect(orphanedComment).not.null;
      expect(orphanedComment?.targetId).toBe(orphanDoc.id);

      // Clean up the orphaned comment manually
      await prisma.comment.delete({ where: { id: comment.id } });
    });
  });
});

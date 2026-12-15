import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentService } from "./document.service.js";
import { DocumentAccessService } from "../document-access/document-access.service.js";
import { DocumentContentService } from "../document-content/document-content.service.js";
import { DocumentVersionService } from "../document-versions/document-version.service.js";
import { CommentService } from "../comments/comment.service.js";
import { WorkspaceRole, DocumentRole, CommentTargetType } from "../../generated/prisma/client.js";
import { ForbiddenError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// Cross-module effective-access regression tests — Real PostgreSQL.
//
// Verifies that the content, version, comment and document (metadata) services all enforce
// the effective permission derived from REAL persisted workspace roles and document
// overrides, re-evaluated on every request after those rows change. Nothing is mocked.
//
// Scope notes:
// - Override grants and downgrades go through the real DocumentAccessService.setDocumentAccess.
// - Override REMOVAL and membership ROLE changes are written directly with Prisma. These tests
//   therefore verify that dependent services re-evaluate the persisted state; they do NOT
//   verify removeDocumentAccess / changeMemberRole themselves (locking, notifications,
//   other side effects), which have their own tests.
// - Tests run sequentially (Vitest default within a file); each test uses its own document.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-xmod-authz-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

// ─── Services under test ─────────────────────────────────────────────────────

const documentService = new DocumentService();
const accessService = new DocumentAccessService();
const contentService = new DocumentContentService();
const versionService = new DocumentVersionService();
const commentService = new CommentService();

// ─── Helpers ─────────────────────────────────────────────────────────────────

function uniqueName(label: string): string {
  return `${TEST_PREFIX}${label}-${randomUUID()}`;
}

async function createUser(label: string) {
  return prisma.user.create({
    data: {
      email: `${uniqueName(label)}@test.local`,
      name: label,
      passwordHash: PASSWORD_HASH,
      isEmailVerified: true,
      verifiedAt: new Date(),
    },
  });
}

/** A document with content at revision 1 and version 1 holding the same content. */
async function createDocumentWithHistory(label: string) {
  const document = await prisma.document.create({
    data: { workspaceId, name: uniqueName(label), createdById: ownerId },
  });
  await Promise.all([
    prisma.documentContent.create({ data: { documentId: document.id, content: { text: "v1" } } }),
    prisma.documentVersion.create({
      data: { documentId: document.id, versionNumber: 1, content: { text: "v1" }, createdById: ownerId },
    }),
  ]);
  return document.id;
}

/** Everything a successful content/version/comment write would change on a document. */
async function documentState(documentId: string) {
  const [content, versions, comments] = await Promise.all([
    prisma.documentContent.findUnique({ where: { documentId } }),
    prisma.documentVersion.count({ where: { documentId } }),
    prisma.comment.count({ where: { targetType: CommentTargetType.DOCUMENT, targetId: documentId } }),
  ]);
  return { revision: content!.revision, content: content!.content, versions, comments };
}

function setWorkspaceRole(userId: string, role: WorkspaceRole) {
  return prisma.workspaceMembership.update({
    where: { workspaceId_userId: { workspaceId, userId } },
    data: { role },
  });
}

/**
 * Every edit-level operation is rejected with ForbiddenError, and the document's content,
 * revision, version count and (when `includeComment`) comment count are unchanged.
 */
async function expectWritesForbidden(documentId: string, userId: string, includeComment: boolean) {
  const before = await documentState(documentId);

  await expect(
    contentService.updateContent(documentId, userId, { content: { text: "hijack" }, revision: before.revision }),
  ).rejects.toBeInstanceOf(ForbiddenError);
  await expect(
    versionService.createVersion(documentId, userId, { expectedRevision: before.revision }),
  ).rejects.toBeInstanceOf(ForbiddenError);
  await expect(
    versionService.restoreVersion(documentId, 1, userId, { expectedRevision: before.revision }),
  ).rejects.toBeInstanceOf(ForbiddenError);
  if (includeComment) {
    await expect(
      commentService.createComment(userId, { content: "probe", targetType: "DOCUMENT", targetId: documentId }),
    ).rejects.toBeInstanceOf(ForbiddenError);
  }

  expect(await documentState(documentId)).toEqual(before);
}

/** Reads remain available: current content, version list and a specific version. */
async function expectReadsAllowed(documentId: string, userId: string) {
  const content = await contentService.getContent(documentId, userId);
  expect(content.documentId).toBe(documentId);

  const versions = await versionService.listVersions(documentId, userId);
  expect(versions.map((v) => v.versionNumber)).toContain(1);

  const version = await versionService.getVersionByNumber(documentId, 1, userId);
  expect(version.content).toEqual({ text: "v1" });
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, documents (content, versions, overrides).
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  // Users cascade the comments they authored and the notifications they received.
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Seed ────────────────────────────────────────────────────────────────────

let workspaceId: string;
let ownerId: string;
let adminId: string;

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();

  const [owner, admin] = await Promise.all([createUser("owner"), createUser("admin")]);
  ownerId = owner.id;
  adminId = admin.id;

  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  workspaceId = workspace.id;
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId, userId: ownerId, role: WorkspaceRole.OWNER },
      { workspaceId, userId: adminId, role: WorkspaceRole.ADMIN },
    ],
  });
}, 60_000);

afterAll(async () => {
  await deleteTestData();
}, 30_000);

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("Effective access is enforced across content, versions, comments and metadata — real PostgreSQL", { timeout: 120_000 }, () => {
  it.each([DocumentRole.VIEWER, DocumentRole.COMMENTER])(
    "a workspace EDITOR restricted by a document %s override cannot edit content or versions; reads remain allowed",
    async (restriction) => {
      const documentId = await createDocumentWithHistory(`restricted-${restriction}`);
      const editor = await createUser(`editor-${restriction}`);
      await prisma.workspaceMembership.create({
        data: { workspaceId, userId: editor.id, role: WorkspaceRole.EDITOR },
      });
      await prisma.documentAccess.create({
        data: { documentId, userId: editor.id, role: restriction, sharedById: ownerId },
      });

      // VIEWER may not comment either; COMMENTER's comment ability is checked separately below.
      await expectWritesForbidden(documentId, editor.id, restriction === DocumentRole.VIEWER);
      await expectReadsAllowed(documentId, editor.id);

      if (restriction === DocumentRole.COMMENTER) {
        const before = await documentState(documentId);
        const comment = await commentService.createComment(editor.id, {
          content: "commenter remark",
          targetType: "DOCUMENT",
          targetId: documentId,
        });
        expect(comment.authorId).toBe(editor.id);

        const after = await documentState(documentId);
        expect(after.comments).toBe(before.comments + 1);
        // Commenting did not touch content or versions
        expect({ ...after, comments: before.comments }).toEqual(before);
      }
    },
  );

  it("a workspace VIEWER granted EDITOR loses write access after a downgrade and after the override is removed", async () => {
    const documentId = await createDocumentWithHistory("granted");
    const viewer = await createUser("granted-viewer");
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId: viewer.id, role: WorkspaceRole.VIEWER },
    });

    // 1. ADMIN grants EDITOR through the real sharing service
    await accessService.setDocumentAccess(workspaceId, adminId, documentId, viewer.id, {
      role: DocumentRole.EDITOR,
    });

    // 2. The grant is honoured by content and version services
    const updated = await contentService.updateContent(documentId, viewer.id, {
      content: { text: "edited by granted viewer" },
      revision: 1,
    });
    expect(updated.revision).toBe(2);
    const checkpoint = await versionService.createVersion(documentId, viewer.id, { expectedRevision: 2 });
    expect(checkpoint.isDuplicate).toBe(false);
    expect(checkpoint.version.versionNumber).toBe(2);

    const afterGrant = await documentState(documentId);
    expect(afterGrant.revision).toBe(2);
    expect(afterGrant.content).toEqual({ text: "edited by granted viewer" });
    expect(afterGrant.versions).toBe(2);

    // 3. ADMIN downgrades the override to VIEWER through the real sharing service
    await accessService.setDocumentAccess(workspaceId, adminId, documentId, viewer.id, {
      role: DocumentRole.VIEWER,
    });
    const downgraded = await prisma.documentAccess.findUnique({
      where: { documentId_userId: { documentId, userId: viewer.id } },
    });
    expect(downgraded!.role).toBe(DocumentRole.VIEWER);

    await expectWritesForbidden(documentId, viewer.id, true);
    await expectReadsAllowed(documentId, viewer.id);

    // 4. Remove the override. removeDocumentAccess runs in a Prisma interactive transaction with
    //    the 5s default timeout and ~10 sequential round trips, which is unreliable on the
    //    high-latency integration database; the row is deleted directly instead. This step
    //    verifies re-evaluation of the persisted state, not the removal service itself.
    await prisma.documentAccess.delete({
      where: { documentId_userId: { documentId, userId: viewer.id } },
    });

    // The inherited workspace VIEWER role still forbids every write; reads remain
    await expectWritesForbidden(documentId, viewer.id, true);
    await expectReadsAllowed(documentId, viewer.id);
  });

  it("a dormant VIEWER override on an ADMIN takes effect after demotion and is dormant again after promotion", async () => {
    const documentId = await createDocumentWithHistory("dormant");
    const formerAdmin = await createUser("dormant-admin");
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId: formerAdmin.id, role: WorkspaceRole.ADMIN },
    });
    // setDocumentAccess refuses OWNER/ADMIN targets, so the dormant override is stored directly,
    // exactly as it exists after a member with an override is promoted.
    await prisma.documentAccess.create({
      data: { documentId, userId: formerAdmin.id, role: DocumentRole.VIEWER, sharedById: ownerId },
    });

    // 1. As ADMIN the override is dormant: writes succeed
    const asAdmin = await contentService.updateContent(documentId, formerAdmin.id, {
      content: { text: "admin edit" },
      revision: 1,
    });
    expect(asAdmin.revision).toBe(2);
    await versionService.createVersion(documentId, formerAdmin.id, { expectedRevision: 2 });
    expect((await documentState(documentId)).versions).toBe(2);

    // 2. Demote to EDITOR (persisted role only; changeMemberRole itself is not under test here).
    //    The stored VIEWER override now restricts effective access.
    await setWorkspaceRole(formerAdmin.id, WorkspaceRole.EDITOR);

    await expectWritesForbidden(documentId, formerAdmin.id, true);
    await expect(
      documentService.deleteDocument(workspaceId, formerAdmin.id, documentId),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(await prisma.document.findUnique({ where: { id: documentId } })).not.toBeNull();

    // 3. Promote back to ADMIN: the override is dormant again and administrative writes succeed
    await setWorkspaceRole(formerAdmin.id, WorkspaceRole.ADMIN);

    const restoredEdit = await contentService.updateContent(documentId, formerAdmin.id, {
      content: { text: "admin edit after promotion" },
      revision: 2,
    });
    expect(restoredEdit.revision).toBe(3);
    await versionService.createVersion(documentId, formerAdmin.id, { expectedRevision: 3 });

    const afterPromotion = await documentState(documentId);
    expect(afterPromotion.revision).toBe(3);
    expect(afterPromotion.content).toEqual({ text: "admin edit after promotion" });
    expect(afterPromotion.versions).toBe(3);

    await expect(
      documentService.deleteDocument(workspaceId, formerAdmin.id, documentId),
    ).resolves.toEqual({ message: "Document deleted successfully" });
    expect(await prisma.document.findUnique({ where: { id: documentId } })).toBeNull();
  });
});

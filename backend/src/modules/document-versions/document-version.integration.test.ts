import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentVersionRepository } from "./document-version.repository.js";
import { DocumentVersionService } from "./document-version.service.js";
import { DocumentContentRepository } from "../document-content/document-content.repository.js";
import {
  NotFoundError,
  ForbiddenError,
  ConflictError,
} from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// Integration tests — Real PostgreSQL via the app's own Prisma client
// ---------------------------------------------------------------------------
// These tests run against the real database using the SAME PrismaClient
// instance that the production code uses. No mocking of Prisma.
//
// Design:
// - Each test creates its OWN Document (and therefore its own DocumentContent).
// - No shared mutable state between tests — eliminates cleanup races.
// - beforeAll: create shared Users, Workspaces, Memberships (read-only fixtures).
// - afterAll: delete Users + Workspaces (cascades everything underneath).
// ---------------------------------------------------------------------------

const versionRepository = new DocumentVersionRepository();
const contentRepository = new DocumentContentRepository();
const versionService = new DocumentVersionService();

// ---------------------------------------------------------------------------
// Shared read-only fixtures (never mutated by individual tests)
// ---------------------------------------------------------------------------
const TEST_PREFIX = "integ-dv-";
const EDITOR_EMAIL = `${TEST_PREFIX}editor@test.local`;
const VIEWER_EMAIL = `${TEST_PREFIX}viewer@test.local`;
const COMMENTER_EMAIL = `${TEST_PREFIX}commenter@test.local`;
const OUTSIDER_EMAIL = `${TEST_PREFIX}outsider@test.local`;
const DELETABLE_EMAIL = `${TEST_PREFIX}deletable@test.local`;
const TEST_PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

let editorUserId: string;
let viewerUserId: string;
let commenterUserId: string;
let outsiderUserId: string;
let deletableUserId: string;
let workspaceId: string;
let workspace2Id: string;

// Track document IDs created by tests for cleanup
const createdDocumentIds: string[] = [];

// ---------------------------------------------------------------------------
// Helper: create a fresh Document for a single test
// ---------------------------------------------------------------------------
async function createFreshDocument(
  nameSuffix: string,
  wsId: string = workspaceId,
): Promise<string> {
  const doc = await prisma.document.create({
    data: {
      workspaceId: wsId,
      name: `${TEST_PREFIX}doc-${nameSuffix}-${Date.now()}`,
      createdById: editorUserId,
    },
  });
  createdDocumentIds.push(doc.id);
  return doc.id;
}

// ---------------------------------------------------------------------------
// Helper: initialize DocumentContent for a document with specific content
// ---------------------------------------------------------------------------
async function initContent(
  documentId: string,
  content: unknown = {},
): Promise<{ revision: number }> {
  const record = await contentRepository.getOrCreate(documentId, content);
  return { revision: record.revision };
}

// ---------------------------------------------------------------------------
// Helper: update DocumentContent and return new revision
// ---------------------------------------------------------------------------
async function updateContent(
  documentId: string,
  expectedRevision: number,
  content: unknown,
): Promise<number> {
  const result = await contentRepository.updateWithRevision(
    documentId,
    expectedRevision,
    content,
  );
  if (result.status !== "SUCCESS") {
    throw new Error(`updateContent failed with status: ${result.status}`);
  }
  return result.data.revision;
}

// ---------------------------------------------------------------------------
// Global setup / teardown
// ---------------------------------------------------------------------------
beforeAll(async () => {
  // Safety check: ensure target is a verified development/test database
  assertTestDatabaseSafety();

  // Clean up leftover data from previously interrupted runs
  for (const email of [
    EDITOR_EMAIL,
    VIEWER_EMAIL,
    COMMENTER_EMAIL,
    OUTSIDER_EMAIL,
    DELETABLE_EMAIL,
  ]) {
    const leftover = await prisma.user.findUnique({ where: { email } });
    if (leftover) {
      await prisma.user.delete({ where: { id: leftover.id } });
    }
  }

  // Clean up leftover workspaces
  await prisma.workspace.deleteMany({
    where: { name: { startsWith: TEST_PREFIX } },
  });

  // 1. Create test users
  const editorUser = await prisma.user.create({
    data: {
      email: EDITOR_EMAIL,
      passwordHash: TEST_PASSWORD_HASH,
      name: "Editor User",
    },
  });
  editorUserId = editorUser.id;

  const viewerUser = await prisma.user.create({
    data: {
      email: VIEWER_EMAIL,
      passwordHash: TEST_PASSWORD_HASH,
      name: "Viewer User",
    },
  });
  viewerUserId = viewerUser.id;

  const commenterUser = await prisma.user.create({
    data: {
      email: COMMENTER_EMAIL,
      passwordHash: TEST_PASSWORD_HASH,
      name: "Commenter User",
    },
  });
  commenterUserId = commenterUser.id;

  const outsiderUser = await prisma.user.create({
    data: {
      email: OUTSIDER_EMAIL,
      passwordHash: TEST_PASSWORD_HASH,
      name: "Outsider User",
    },
  });
  outsiderUserId = outsiderUser.id;

  const deletableUser = await prisma.user.create({
    data: {
      email: DELETABLE_EMAIL,
      passwordHash: TEST_PASSWORD_HASH,
      name: "Deletable User",
    },
  });
  deletableUserId = deletableUser.id;

  // 2. Create workspaces
  const ws = await prisma.workspace.create({
    data: { name: `${TEST_PREFIX}workspace-1` },
  });
  workspaceId = ws.id;

  const ws2 = await prisma.workspace.create({
    data: { name: `${TEST_PREFIX}workspace-2` },
  });
  workspace2Id = ws2.id;

  // 3. Create memberships
  // Editor in workspace 1 (EDITOR role)
  await prisma.workspaceMembership.create({
    data: { workspaceId, userId: editorUserId, role: "EDITOR" },
  });

  // Viewer in workspace 1 (VIEWER role)
  await prisma.workspaceMembership.create({
    data: { workspaceId, userId: viewerUserId, role: "VIEWER" },
  });

  // Commenter in workspace 1 — use document-level override
  // First add as VIEWER at workspace level, then override at document level
  await prisma.workspaceMembership.create({
    data: { workspaceId, userId: commenterUserId, role: "VIEWER" },
  });

  // Deletable user as EDITOR in workspace 1
  await prisma.workspaceMembership.create({
    data: { workspaceId, userId: deletableUserId, role: "EDITOR" },
  });

  // Outsider in workspace 2 only (NOT in workspace 1)
  await prisma.workspaceMembership.create({
    data: { workspaceId: workspace2Id, userId: outsiderUserId, role: "EDITOR" },
  });

  // Editor in workspace 2 (for isolation tests)
  await prisma.workspaceMembership.create({
    data: { workspaceId: workspace2Id, userId: editorUserId, role: "EDITOR" },
  });
}, 30_000);

afterAll(async () => {
  // Bulk deletes (3 round trips instead of one per row); same rows, same order.
  // 1. Documents created by tests (cascades DocumentContent + DocumentVersion).
  //    deleteMany silently skips rows already deleted by the cascade test.
  await prisma.document.deleteMany({ where: { id: { in: createdDocumentIds } } });

  // 2. Test workspaces (cascades memberships)
  await prisma.workspace.deleteMany({
    where: { id: { in: [workspaceId, workspace2Id].filter(Boolean) } },
  });

  // 3. Test users. deletableUserId refers to the user recreated by the user-deletion test.
  await prisma.user.deleteMany({
    where: {
      id: {
        in: [
          editorUserId,
          viewerUserId,
          commenterUserId,
          outsiderUserId,
          deletableUserId,
        ].filter(Boolean),
      },
    },
  });
}, 30_000);

// ===========================================================================
// 1. Basic checkpoint creation
// ===========================================================================
describe("Integration: Basic checkpoint creation", () => {
  it("creates V1 containing exactly the authoritative current content", async () => {
    const docId = await createFreshDocument("basic-v1");
    const content = { type: "doc", blocks: [{ type: "paragraph", text: "Hello" }] };
    await initContent(docId, content);

    const result = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    expect(result.isDuplicate).toBe(false);
    expect(result.version.versionNumber).toBe(1);
    expect(result.version.content).toEqual(content);
    expect(result.version.documentId).toBe(docId);
    expect(result.version.createdById).toBe(editorUserId);
    expect(result.version.createdAt).toBeInstanceOf(Date);

    // Verify current DocumentContent is unchanged
    const currentContent = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(currentContent!.content).toEqual(content);
    expect(currentContent!.revision).toBe(1);
  }, 30_000);

  it("creates V2 after content update and V1 remains immutable", async () => {
    const docId = await createFreshDocument("basic-v2");
    const contentA = { v: "A" };
    const contentB = { v: "B" };

    await initContent(docId, contentA);

    // Create V1
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Update content
    await updateContent(docId, 1, contentB);

    // Create V2
    const result = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 2,
    });

    expect(result.version.versionNumber).toBe(2);
    expect(result.version.content).toEqual(contentB);

    // Verify V1 remains immutable in database
    const v1 = await prisma.documentVersion.findUnique({
      where: { documentId_versionNumber: { documentId: docId, versionNumber: 1 } },
    });
    expect(v1!.content).toEqual(contentA);
  }, 30_000);

  it("verifies creator metadata is correct", async () => {
    const docId = await createFreshDocument("creator-meta");
    await initContent(docId);

    const result = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    expect(result.version.createdById).toBe(editorUserId);
    expect(result.version.createdBy).not.toBeNull();
    expect(result.version.createdBy!.email).toBe(EDITOR_EMAIL);
    expect(result.version.createdBy!.name).toBe("Editor User");
  }, 30_000);
});

// ===========================================================================
// 2. Server-authoritative content
// ===========================================================================
describe("Integration: Server-authoritative content", () => {
  it("snapshots server-side content, not client-supplied content", async () => {
    const docId = await createFreshDocument("server-auth");
    const serverContent = { authoritative: true, source: "server" };
    await initContent(docId, serverContent);

    // The createVersion interface only accepts expectedRevision
    // The service reads content from DocumentContent, never from client
    const result = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    expect(result.version.content).toEqual(serverContent);

    // Direct database verification
    const dbVersion = await prisma.documentVersion.findUnique({
      where: {
        documentId_versionNumber: { documentId: docId, versionNumber: 1 },
      },
    });
    expect(dbVersion!.content).toEqual(serverContent);
  }, 30_000);

  it("throws NotFoundError when a document exists without a DocumentContent record", async () => {
    const docId = await createFreshDocument("server-auth-no-content");

    // Deliberately do not call initContent(docId).
    await expect(
      versionService.createVersion(docId, editorUserId, {
        expectedRevision: 1,
      }),
    ).rejects.toThrow(NotFoundError);

    const versions = await prisma.documentVersion.findMany({
      where: { documentId: docId },
    });
    expect(versions).toHaveLength(0);
  }, 30_000);
});

// ===========================================================================
// 3. Expected revision / OCC
// ===========================================================================
describe("Integration: Expected revision / OCC", () => {
  it("correct expectedRevision succeeds", async () => {
    const docId = await createFreshDocument("occ-correct");
    await initContent(docId);

    const result = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    expect(result.isDuplicate).toBe(false);
    expect(result.version.versionNumber).toBe(1);
  }, 30_000);

  it("stale expectedRevision throws ConflictError", async () => {
    const docId = await createFreshDocument("occ-stale");
    await initContent(docId);
    await updateContent(docId, 1, { updated: true });
    // Current revision is 2

    await expect(
      versionService.createVersion(docId, editorUserId, {
        expectedRevision: 1, // Stale
      }),
    ).rejects.toThrow(ConflictError);
  }, 30_000);

  it("conflict does NOT create a version", async () => {
    const docId = await createFreshDocument("occ-no-version");
    await initContent(docId);
    await updateContent(docId, 1, { updated: true });

    await expect(
      versionService.createVersion(docId, editorUserId, {
        expectedRevision: 1,
      }),
    ).rejects.toThrow(ConflictError);

    const versions = await prisma.documentVersion.findMany({
      where: { documentId: docId },
    });
    expect(versions).toHaveLength(0);
  }, 30_000);

  it("conflict does NOT modify current content or revision", async () => {
    const docId = await createFreshDocument("occ-no-modify");
    const content = { protected: true };
    await initContent(docId, content);
    await updateContent(docId, 1, { updated: true });
    // Current content = { updated: true }, revision = 2

    const beforeContent = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });

    await expect(
      versionService.createVersion(docId, editorUserId, {
        expectedRevision: 1,
      }),
    ).rejects.toThrow(ConflictError);

    const afterContent = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(afterContent!.revision).toBe(beforeContent!.revision);
    expect(afterContent!.content).toEqual(beforeContent!.content);
  }, 30_000);

  it("conflict error message reports the current revision", async () => {
    const docId = await createFreshDocument("occ-report-rev");
    await initContent(docId);
    await updateContent(docId, 1, { v: 2 });
    await updateContent(docId, 2, { v: 3 });
    // Current revision = 3

    try {
      await versionService.createVersion(docId, editorUserId, {
        expectedRevision: 1,
      });
      expect.fail("Should have thrown ConflictError");
    } catch (error) {
      expect(error).toBeInstanceOf(ConflictError);
      expect((error as ConflictError).message).toContain("3");
    }
  }, 30_000);
});

// ===========================================================================
// 4. Version numbering
// ===========================================================================
describe("Integration: Version numbering", () => {
  it("first checkpoint = V1", async () => {
    const docId = await createFreshDocument("numbering-v1");
    await initContent(docId);

    const result = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });
    expect(result.version.versionNumber).toBe(1);
  }, 30_000);

  it("subsequent checkpoints increment sequentially", async () => {
    const docId = await createFreshDocument("numbering-seq");
    await initContent(docId, { v: 1 });

    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    await updateContent(docId, 1, { v: 2 });
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 2,
    });

    await updateContent(docId, 2, { v: 3 });
    const result = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 3,
    });

    expect(result.version.versionNumber).toBe(3);
  }, 30_000);

  it("version numbers are scoped per document — separate docs can both have V1", async () => {
    const docIdA = await createFreshDocument("numbering-scope-a");
    const docIdB = await createFreshDocument("numbering-scope-b");

    await initContent(docIdA, { doc: "A" });
    await initContent(docIdB, { doc: "B" });

    const resultA = await versionService.createVersion(docIdA, editorUserId, {
      expectedRevision: 1,
    });
    const resultB = await versionService.createVersion(docIdB, editorUserId, {
      expectedRevision: 1,
    });

    expect(resultA.version.versionNumber).toBe(1);
    expect(resultB.version.versionNumber).toBe(1);
  }, 30_000);

  it("database unique constraint prevents duplicate (documentId, versionNumber)", async () => {
    const docId = await createFreshDocument("numbering-unique");
    await initContent(docId);

    // Create V1 through service
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Attempt raw duplicate insert
    await expect(
      prisma.documentVersion.create({
        data: {
          documentId: docId,
          versionNumber: 1,
          content: { duplicate: true },
          createdById: editorUserId,
        },
      }),
    ).rejects.toThrow();
  }, 30_000);
});

// ===========================================================================
// 5. Concurrent checkpoint creation
// ===========================================================================
describe("Integration: Concurrent checkpoint creation", () => {
  it("preserves database integrity when two concurrent checkpoints target the same document", async () => {
    const docId = await createFreshDocument("concurrent-create");
    await initContent(docId, { initial: true });

    // Update content so two checkpoints can be created
    await updateContent(docId, 1, { v: 2 });

    // Both will read the same latest version number and attempt to create the next
    const [resultA, resultB] = await Promise.all([
      versionRepository.createVersion(docId, { v: 2 }, editorUserId),
      versionRepository.createVersion(docId, { v: 2 }, editorUserId),
    ]);

    // Both should succeed due to retry logic — they'll get distinct version numbers
    // OR one may hit VERSION_NUMBER_CONFLICT after exhausting retries
    const successes = [resultA, resultB].filter(
      (r) => r.status === "SUCCESS",
    );

    // At least one must succeed
    expect(successes.length).toBeGreaterThanOrEqual(1);

    // Verify no duplicate version numbers in the database
    const versions = await prisma.documentVersion.findMany({
      where: { documentId: docId },
      orderBy: { versionNumber: "asc" },
    });

    const versionNumbers = versions.map((v) => v.versionNumber);
    const uniqueVersionNumbers = [...new Set(versionNumbers)];
    expect(versionNumbers).toEqual(uniqueVersionNumbers);

    // If both succeeded, they must have distinct version numbers
    if (successes.length === 2) {
      const vn1 = (successes[0] as { status: "SUCCESS"; data: { versionNumber: number } }).data.versionNumber;
      const vn2 = (successes[1] as { status: "SUCCESS"; data: { versionNumber: number } }).data.versionNumber;
      expect(vn1).not.toBe(vn2);
    }
  }, 30_000);
});

// ===========================================================================
// 6. Version listing
// ===========================================================================
describe("Integration: Version listing", () => {
  it("returns versions in descending versionNumber order without content", async () => {
    const docId = await createFreshDocument("list-order");
    await initContent(docId, { v: 1 });

    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });
    await updateContent(docId, 1, { v: 2 });
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 2,
    });
    await updateContent(docId, 2, { v: 3 });
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 3,
    });

    const versions = await versionService.listVersions(
      docId,
      editorUserId,
    );

    expect(versions).toHaveLength(3);
    expect(versions[0].versionNumber).toBe(3);
    expect(versions[1].versionNumber).toBe(2);
    expect(versions[2].versionNumber).toBe(1);

    // Summaries should NOT contain content
    for (const v of versions) {
      expect(v).not.toHaveProperty("content");
    }
  }, 30_000);

  it("limit restricts the number of returned versions", async () => {
    const docId = await createFreshDocument("list-limit");
    await initContent(docId, { v: 1 });

    for (let i = 1; i <= 5; i++) {
      await versionService.createVersion(docId, editorUserId, {
        expectedRevision: i,
      });
      if (i < 5) {
        await updateContent(docId, i, { v: i + 1 });
      }
    }

    const limited = await versionService.listVersions(docId, editorUserId, {
      limit: 2,
    });
    expect(limited).toHaveLength(2);
    expect(limited[0].versionNumber).toBe(5);
    expect(limited[1].versionNumber).toBe(4);
  }, 60_000);

  it("offset skips versions correctly", async () => {
    const docId = await createFreshDocument("list-offset");
    await initContent(docId, { v: 1 });

    for (let i = 1; i <= 5; i++) {
      await versionService.createVersion(docId, editorUserId, {
        expectedRevision: i,
      });
      if (i < 5) {
        await updateContent(docId, i, { v: i + 1 });
      }
    }

    const page2 = await versionService.listVersions(docId, editorUserId, {
      limit: 2,
      offset: 2,
    });
    expect(page2).toHaveLength(2);
    expect(page2[0].versionNumber).toBe(3);
    expect(page2[1].versionNumber).toBe(2);
  }, 60_000);

  it("viewer can list versions", async () => {
    const docId = await createFreshDocument("list-viewer");
    await initContent(docId);
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    const versions = await versionService.listVersions(
      docId,
      viewerUserId,
    );
    expect(versions).toHaveLength(1);
  }, 30_000);
});

// ===========================================================================
// 7. Get specific version
// ===========================================================================
describe("Integration: Get specific version", () => {
  it("returns exact historical snapshot content, not current content", async () => {
    const docId = await createFreshDocument("get-snapshot");
    const v1Content = { snapshot: "original" };
    await initContent(docId, v1Content);

    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Now update current content
    await updateContent(docId, 1, { snapshot: "modified" });

    const version = await versionService.getVersionByNumber(
      docId,
      1,
      editorUserId,
    );

    // Historical snapshot must return original content
    expect(version.content).toEqual(v1Content);
    expect(version.versionNumber).toBe(1);
  }, 30_000);

  it("non-existent version throws NotFoundError", async () => {
    const docId = await createFreshDocument("get-404");
    await initContent(docId);

    await expect(
      versionService.getVersionByNumber(docId, 999, editorUserId),
    ).rejects.toThrow(NotFoundError);
  }, 30_000);

  it("access control is enforced — outsider cannot get version", async () => {
    const docId = await createFreshDocument("get-access");
    await initContent(docId);
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Outsider (not a member of workspace 1) cannot access
    await expect(
      versionService.getVersionByNumber(docId, 1, outsiderUserId),
    ).rejects.toThrow(NotFoundError);
  }, 30_000);
});

// ===========================================================================
// 8. Restore correctness
// ===========================================================================
describe("Integration: Restore correctness", () => {
  it("restoring V1 creates V4 with V1 content and updates current content", async () => {
    const docId = await createFreshDocument("restore-correct");
    const contentA = { content: "A" };
    const contentB = { content: "B" };
    const contentC = { content: "C" };

    await initContent(docId, contentA);

    // V1 = A
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Update to B, V2 = B
    await updateContent(docId, 1, contentB);
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 2,
    });

    // Update to C, V3 = C
    await updateContent(docId, 2, contentC);
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 3,
    });

    // Current revision is 3. Restore V1.
    const restoreResult = await versionService.restoreVersion(
      docId,
      1,
      editorUserId,
      { expectedRevision: 3 },
    );

    // Verify V4 is created
    expect(restoreResult.version.versionNumber).toBe(4);
    expect(restoreResult.version.content).toEqual(contentA);
    expect(restoreResult.version.createdById).toBe(editorUserId);

    // Verify current content is now A
    expect(restoreResult.content.content).toEqual(contentA);
    expect(restoreResult.content.revision).toBe(4);

    // Verify V1, V2, V3 remain unchanged
    const v1 = await prisma.documentVersion.findUnique({
      where: { documentId_versionNumber: { documentId: docId, versionNumber: 1 } },
    });
    const v2 = await prisma.documentVersion.findUnique({
      where: { documentId_versionNumber: { documentId: docId, versionNumber: 2 } },
    });
    const v3 = await prisma.documentVersion.findUnique({
      where: { documentId_versionNumber: { documentId: docId, versionNumber: 3 } },
    });

    expect(v1!.content).toEqual(contentA);
    expect(v2!.content).toEqual(contentB);
    expect(v3!.content).toEqual(contentC);

    // Verify current revision incremented exactly once (3 → 4)
    const currentContent = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(currentContent!.revision).toBe(4);
    expect(currentContent!.content).toEqual(contentA);

    // Verify total of 4 versions exist (restore does not delete future history)
    const allVersions = await prisma.documentVersion.findMany({
      where: { documentId: docId },
    });
    expect(allVersions).toHaveLength(4);
  }, 60_000);

  it("restore is attributed to the restoring user, not the original creator", async () => {
    const docId = await createFreshDocument("restore-attribution");
    await initContent(docId, { original: true });

    // Create V1 as deletable user
    await versionService.createVersion(docId, deletableUserId, {
      expectedRevision: 1,
    });

    // Update content, create V2 as editor
    await updateContent(docId, 1, { updated: true });
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 2,
    });

    // Restore V1 as editor — the restore version should be attributed to editor
    const result = await versionService.restoreVersion(
      docId,
      1,
      editorUserId,
      { expectedRevision: 2 },
    );

    expect(result.version.createdById).toBe(editorUserId);
  }, 60_000);
});

// ===========================================================================
// 9. Restore with stale revision
// ===========================================================================
describe("Integration: Restore with stale revision", () => {
  it("stale expectedRevision returns ConflictError", async () => {
    const docId = await createFreshDocument("restore-stale");
    await initContent(docId, { v: 1 });

    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Update content twice (revision 1 → 2 → 3)
    await updateContent(docId, 1, { v: 2 });
    await updateContent(docId, 2, { v: 3 });

    // Attempt restore with stale revision 1
    await expect(
      versionService.restoreVersion(docId, 1, editorUserId, {
        expectedRevision: 1,
      }),
    ).rejects.toThrow(ConflictError);
  }, 30_000);

  it("failed restore does NOT create a version or modify content", async () => {
    const docId = await createFreshDocument("restore-stale-state");
    await initContent(docId, { v: 1 });

    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    await updateContent(docId, 1, { v: 2 });

    const contentBefore = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    const versionCountBefore = await prisma.documentVersion.count({
      where: { documentId: docId },
    });

    await expect(
      versionService.restoreVersion(docId, 1, editorUserId, {
        expectedRevision: 1, // Stale — current is 2
      }),
    ).rejects.toThrow(ConflictError);

    const contentAfter = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    const versionCountAfter = await prisma.documentVersion.count({
      where: { documentId: docId },
    });

    expect(contentAfter!.revision).toBe(contentBefore!.revision);
    expect(contentAfter!.content).toEqual(contentBefore!.content);
    expect(versionCountAfter).toBe(versionCountBefore);
  }, 30_000);
});

// ===========================================================================
// 10. Concurrent restore — CRITICAL
// ===========================================================================
describe("Integration: Concurrent restore — CRITICAL", () => {
  it("exactly one of two concurrent restores with the same expectedRevision succeeds", async () => {
    const docId = await createFreshDocument("concurrent-restore");
    const contentA = { content: "A" };
    const contentB = { content: "B" };
    const contentC = { content: "C" };

    await initContent(docId, contentA);

    // V1 = A
    await versionRepository.createVersion(docId, contentA, editorUserId);

    // Update to B, V2 = B
    await updateContent(docId, 1, contentB);
    await versionRepository.createVersion(docId, contentB, editorUserId);

    // Update to C, revision now at 3
    await updateContent(docId, 2, contentC);

    // Snapshot state: revision = 3, V1 = A, V2 = B
    const contentBeforeRestore = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(contentBeforeRestore!.revision).toBe(3);

    // Two concurrent restores with the same expectedRevision = 3
    const [restoreA, restoreB] = await Promise.allSettled([
      versionRepository.restoreVersion(docId, 1, 3, editorUserId),
      versionRepository.restoreVersion(docId, 2, 3, editorUserId),
    ]);

    // Both must fulfill — restoreVersion returns discriminated results, never throws for expected cases
    if (restoreA.status === "rejected") {
      throw new Error(
        `Restore A unexpectedly rejected: ${restoreA.reason instanceof Error ? restoreA.reason.message : String(restoreA.reason)}`,
      );
    }
    if (restoreB.status === "rejected") {
      throw new Error(
        `Restore B unexpectedly rejected: ${restoreB.reason instanceof Error ? restoreB.reason.message : String(restoreB.reason)}`,
      );
    }

    const results = [restoreA.value, restoreB.value];

    const successes = results.filter((r) => r.status === "SUCCESS");
    const conflicts = results.filter((r) => r.status === "CONTENT_CONFLICT");

    // Exactly one SUCCESS and exactly one CONFLICT
    expect(successes).toHaveLength(1);
    expect(conflicts).toHaveLength(1);

    // Successful operation increments revision from 3 → 4
    const currentContent = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(currentContent!.revision).toBe(4);

    // Winner's content is now the current content
    const successResult = successes[0];
    if (successResult.status === "SUCCESS") {
      expect(currentContent!.content).toEqual(
        successResult.data.content.content,
      );
    }

    // Only one restore version was created (V3 is the restore)
    const allVersions = await prisma.documentVersion.findMany({
      where: { documentId: docId },
      orderBy: { versionNumber: "asc" },
    });

    // V1, V2, and exactly one restore version (V3)
    expect(allVersions).toHaveLength(3);
    expect(allVersions[2].versionNumber).toBe(3);

    // No partial transaction state
    const versionNumbers = allVersions.map((v) => v.versionNumber);
    expect(versionNumbers).toEqual([1, 2, 3]);
  }, 60_000);
});

// ===========================================================================
// 11. Transaction atomicity
// ===========================================================================
describe("Integration: Transaction atomicity", () => {
  it("restore to non-existent version does not modify content or create version", async () => {
    const docId = await createFreshDocument("atomicity-version-404");
    await initContent(docId, { preserved: true });

    const contentBefore = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    const versionCountBefore = await prisma.documentVersion.count({
      where: { documentId: docId },
    });

    const result = await versionRepository.restoreVersion(
      docId,
      999,
      1,
      editorUserId,
    );

    expect(result.status).toBe("VERSION_NOT_FOUND");

    // Verify nothing changed
    const contentAfter = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    const versionCountAfter = await prisma.documentVersion.count({
      where: { documentId: docId },
    });

    expect(contentAfter!.revision).toBe(contentBefore!.revision);
    expect(contentAfter!.content).toEqual(contentBefore!.content);
    expect(versionCountAfter).toBe(versionCountBefore);
  }, 30_000);

  it("restore with revision conflict does not partially update content or insert version", async () => {
    const docId = await createFreshDocument("atomicity-conflict");
    await initContent(docId, { v: 1 });

    await versionRepository.createVersion(docId, { v: 1 }, editorUserId);
    await updateContent(docId, 1, { v: 2 });

    // Attempt restore with stale revision
    const result = await versionRepository.restoreVersion(
      docId,
      1,
      1, // Stale — current is 2
      editorUserId,
    );

    expect(result.status).toBe("CONTENT_CONFLICT");

    // Verify no partial state
    const currentContent = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(currentContent!.revision).toBe(2);
    expect(currentContent!.content).toEqual({ v: 2 });

    const versions = await prisma.documentVersion.findMany({
      where: { documentId: docId },
    });
    expect(versions).toHaveLength(1); // Only the original V1
  }, 30_000);

  it("CONTENT_NOT_FOUND when document has no content record", async () => {
    const docId = await createFreshDocument("atomicity-no-content");

    // Create a version record directly (bypassing normal flow for this edge case)
    await prisma.documentVersion.create({
      data: {
        documentId: docId,
        versionNumber: 1,
        content: { test: true },
        createdById: editorUserId,
      },
    });

    const result = await versionRepository.restoreVersion(
      docId,
      1,
      1,
      editorUserId,
    );

    expect(result.status).toBe("CONTENT_NOT_FOUND");
  }, 30_000);
});

// ===========================================================================
// 12. Permissions
// ===========================================================================
describe("Integration: Permissions", () => {
  it("VIEWER can list versions", async () => {
    const docId = await createFreshDocument("perm-viewer-list");
    await initContent(docId);
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    const versions = await versionService.listVersions(
      docId,
      viewerUserId,
    );
    expect(versions.length).toBeGreaterThanOrEqual(1);
  }, 30_000);

  it("VIEWER can get a specific version", async () => {
    const docId = await createFreshDocument("perm-viewer-get");
    await initContent(docId, { viewable: true });
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    const version = await versionService.getVersionByNumber(
      docId,
      1,
      viewerUserId,
    );
    expect(version.content).toEqual({ viewable: true });
  }, 30_000);

  it("VIEWER cannot create a checkpoint", async () => {
    const docId = await createFreshDocument("perm-viewer-create");
    await initContent(docId);

    await expect(
      versionService.createVersion(docId, viewerUserId, {
        expectedRevision: 1,
      }),
    ).rejects.toThrow(ForbiddenError);
  }, 30_000);

  it("VIEWER cannot restore a version", async () => {
    const docId = await createFreshDocument("perm-viewer-restore");
    await initContent(docId, { v: 1 });
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });
    await updateContent(docId, 1, { v: 2 });

    await expect(
      versionService.restoreVersion(docId, 1, viewerUserId, {
        expectedRevision: 2,
      }),
    ).rejects.toThrow(ForbiddenError);
  }, 30_000);

  it("COMMENTER (document-level) can list and get versions", async () => {
    const docId = await createFreshDocument("perm-commenter-read");
    await initContent(docId, { readable: true });
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Set commenter document-level override
    await prisma.documentAccess.upsert({
      where: {
        documentId_userId: { documentId: docId, userId: commenterUserId },
      },
      create: {
        documentId: docId,
        userId: commenterUserId,
        role: "COMMENTER",
      },
      update: { role: "COMMENTER" },
    });

    const versions = await versionService.listVersions(
      docId,
      commenterUserId,
    );
    expect(versions.length).toBeGreaterThanOrEqual(1);

    const version = await versionService.getVersionByNumber(
      docId,
      1,
      commenterUserId,
    );
    expect(version.content).toEqual({ readable: true });
  }, 30_000);

  it("COMMENTER cannot create a checkpoint", async () => {
    const docId = await createFreshDocument("perm-commenter-create");
    await initContent(docId);

    await prisma.documentAccess.upsert({
      where: {
        documentId_userId: { documentId: docId, userId: commenterUserId },
      },
      create: {
        documentId: docId,
        userId: commenterUserId,
        role: "COMMENTER",
      },
      update: { role: "COMMENTER" },
    });

    await expect(
      versionService.createVersion(docId, commenterUserId, {
        expectedRevision: 1,
      }),
    ).rejects.toThrow(ForbiddenError);
  }, 30_000);

  it("COMMENTER cannot restore", async () => {
    const docId = await createFreshDocument("perm-commenter-restore");
    await initContent(docId, { v: 1 });
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });
    await updateContent(docId, 1, { v: 2 });

    await prisma.documentAccess.upsert({
      where: {
        documentId_userId: { documentId: docId, userId: commenterUserId },
      },
      create: {
        documentId: docId,
        userId: commenterUserId,
        role: "COMMENTER",
      },
      update: { role: "COMMENTER" },
    });

    await expect(
      versionService.restoreVersion(docId, 1, commenterUserId, {
        expectedRevision: 2,
      }),
    ).rejects.toThrow(ForbiddenError);
  }, 30_000);

  it("EDITOR can create checkpoint and restore", async () => {
    const docId = await createFreshDocument("perm-editor");
    await initContent(docId, { editable: true });

    const createResult = await versionService.createVersion(
      docId,
      editorUserId,
      { expectedRevision: 1 },
    );
    expect(createResult.isDuplicate).toBe(false);

    await updateContent(docId, 1, { editable: "modified" });

    const restoreResult = await versionService.restoreVersion(
      docId,
      1,
      editorUserId,
      { expectedRevision: 2 },
    );
    expect(restoreResult.version.versionNumber).toBe(2);
  }, 30_000);

  it("non-member cannot access version history", async () => {
    const docId = await createFreshDocument("perm-nonmember");
    await initContent(docId);
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Outsider is not a member of workspace 1
    await expect(
      versionService.listVersions(docId, outsiderUserId),
    ).rejects.toThrow(NotFoundError);

    await expect(
      versionService.getVersionByNumber(docId, 1, outsiderUserId),
    ).rejects.toThrow(NotFoundError);

    await expect(
      versionService.createVersion(docId, outsiderUserId, {
        expectedRevision: 1,
      }),
    ).rejects.toThrow(NotFoundError);

    await expect(
      versionService.restoreVersion(docId, 1, outsiderUserId, {
        expectedRevision: 1,
      }),
    ).rejects.toThrow(NotFoundError);
  }, 30_000);
});

// ===========================================================================
// 13. Document isolation
// ===========================================================================
describe("Integration: Document isolation", () => {
  it("version numbers are independent per document", async () => {
    const docIdA = await createFreshDocument("iso-doc-a");
    const docIdB = await createFreshDocument("iso-doc-b");

    await initContent(docIdA, { doc: "A" });
    await initContent(docIdB, { doc: "B" });

    await versionService.createVersion(docIdA, editorUserId, {
      expectedRevision: 1,
    });
    await updateContent(docIdA, 1, { doc: "A2" });
    await versionService.createVersion(docIdA, editorUserId, {
      expectedRevision: 2,
    });

    await versionService.createVersion(docIdB, editorUserId, {
      expectedRevision: 1,
    });

    // Doc A has V1, V2. Doc B has V1.
    const versionsA = await versionService.listVersions(docIdA, editorUserId);
    const versionsB = await versionService.listVersions(docIdB, editorUserId);

    expect(versionsA).toHaveLength(2);
    expect(versionsB).toHaveLength(1);
  }, 60_000);

  it("cannot access another document's version by knowing its version number", async () => {
    const docIdA = await createFreshDocument("iso-cross-access");
    const docIdB = await createFreshDocument("iso-cross-target");

    await initContent(docIdA, { secret: "A" });
    await initContent(docIdB, { secret: "B" });

    await versionService.createVersion(docIdA, editorUserId, {
      expectedRevision: 1,
    });
    await versionService.createVersion(docIdB, editorUserId, {
      expectedRevision: 1,
    });

    // Trying to get docA's V1 using docB's documentId should fail
    // because versions are scoped by (documentId, versionNumber)
    const versionFromB = await versionRepository.findByVersionNumber(
      docIdB,
      1,
    );
    expect(versionFromB!.content).toEqual({ secret: "B" });

    // Getting V1 from docA returns A's content, not B's
    const versionFromA = await versionRepository.findByVersionNumber(
      docIdA,
      1,
    );
    expect(versionFromA!.content).toEqual({ secret: "A" });
  }, 30_000);

  it("cross-workspace document versions are inaccessible", async () => {
    // Create document in workspace 2
    const ws2DocId = await createFreshDocument("iso-workspace", workspace2Id);
    await initContent(ws2DocId, { ws2: true });
    await versionService.createVersion(ws2DocId, editorUserId, {
      expectedRevision: 1,
    });

    // Viewer in workspace 1 cannot access workspace 2's document
    await expect(
      versionService.listVersions(ws2DocId, viewerUserId),
    ).rejects.toThrow(NotFoundError);
  }, 30_000);
});

// ===========================================================================
// 14. User deletion / creator preservation
// ===========================================================================
describe("Integration: User deletion / creator preservation", () => {
  it("historical versions survive creator deletion with createdById = NULL", async () => {
    const docId = await createFreshDocument("user-delete");
    const versionContent = { created_by_deletable: true };
    await initContent(docId, versionContent);

    // Create version as deletable user
    await versionService.createVersion(docId, deletableUserId, {
      expectedRevision: 1,
    });

    // Verify version exists with creator
    const versionBefore = await prisma.documentVersion.findUnique({
      where: {
        documentId_versionNumber: { documentId: docId, versionNumber: 1 },
      },
    });
    expect(versionBefore!.createdById).toBe(deletableUserId);

    // Delete the user
    await prisma.user.delete({ where: { id: deletableUserId } });

    // Verify version still exists
    const versionAfter = await prisma.documentVersion.findUnique({
      where: {
        documentId_versionNumber: { documentId: docId, versionNumber: 1 },
      },
    });

    expect(versionAfter).not.toBeNull();
    expect(versionAfter!.createdById).toBeNull(); // SetNull
    expect(versionAfter!.content).toEqual(versionContent);
    expect(versionAfter!.versionNumber).toBe(1);

    // Verify the version count is unchanged
    const allVersions = await prisma.documentVersion.findMany({
      where: { documentId: docId },
    });
    expect(allVersions).toHaveLength(1);

    // Recreate the deletable user for afterAll cleanup
    const newUser = await prisma.user.create({
      data: {
        email: DELETABLE_EMAIL,
        passwordHash: TEST_PASSWORD_HASH,
        name: "Deletable User Recreated",
      },
    });
    deletableUserId = newUser.id;

    // Re-add membership
    await prisma.workspaceMembership.create({
      data: { workspaceId, userId: deletableUserId, role: "EDITOR" },
    });
  }, 30_000);
});

// ===========================================================================
// 15. Document deletion cascade
// ===========================================================================
describe("Integration: Document deletion cascade", () => {
  it("deleting a document cascades all its versions", async () => {
    const docId = await createFreshDocument("cascade-versions");
    await initContent(docId, { v: 1 });

    // Create multiple versions
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });
    await updateContent(docId, 1, { v: 2 });
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 2,
    });

    // Verify versions exist
    const versionsBefore = await prisma.documentVersion.findMany({
      where: { documentId: docId },
    });
    expect(versionsBefore).toHaveLength(2);

    // Delete the document
    await prisma.document.delete({ where: { id: docId } });

    // Verify content is gone
    const contentAfter = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(contentAfter).toBeNull();

    // Verify all versions are gone
    const versionsAfter = await prisma.documentVersion.findMany({
      where: { documentId: docId },
    });
    expect(versionsAfter).toHaveLength(0);

    // Remove from tracking
    const idx = createdDocumentIds.indexOf(docId);
    if (idx > -1) createdDocumentIds.splice(idx, 1);
  }, 30_000);
});

// ===========================================================================
// 16. Immutability
// ===========================================================================
describe("Integration: Immutability", () => {
  it("existing version content is never mutated by later current-content changes", async () => {
    const docId = await createFreshDocument("immutability");
    const v1Content = { immutable: "snapshot", data: [1, 2, 3] };
    await initContent(docId, v1Content);

    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Make several content updates
    await updateContent(docId, 1, { completely: "different" });
    await updateContent(docId, 2, { another: "change" });
    await updateContent(docId, 3, { yet: "more" });

    // V1 must still contain the original content
    const v1 = await prisma.documentVersion.findUnique({
      where: {
        documentId_versionNumber: { documentId: docId, versionNumber: 1 },
      },
    });
    expect(v1!.content).toEqual(v1Content);
  }, 30_000);

  it("restore creates a new version rather than modifying the target version", async () => {
    const docId = await createFreshDocument("immut-restore");
    const contentA = { v: "A" };
    const contentB = { v: "B" };

    await initContent(docId, contentA);
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    await updateContent(docId, 1, contentB);
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 2,
    });

    // Restore V1
    await versionService.restoreVersion(docId, 1, editorUserId, {
      expectedRevision: 2,
    });

    // V1 unchanged
    const v1 = await prisma.documentVersion.findUnique({
      where: {
        documentId_versionNumber: { documentId: docId, versionNumber: 1 },
      },
    });
    expect(v1!.content).toEqual(contentA);

    // V2 unchanged
    const v2 = await prisma.documentVersion.findUnique({
      where: {
        documentId_versionNumber: { documentId: docId, versionNumber: 2 },
      },
    });
    expect(v2!.content).toEqual(contentB);

    // V3 is the new restore version
    const v3 = await prisma.documentVersion.findUnique({
      where: {
        documentId_versionNumber: { documentId: docId, versionNumber: 3 },
      },
    });
    expect(v3).not.toBeNull();
    expect(v3!.content).toEqual(contentA);
  }, 30_000);
});

// ===========================================================================
// 17. JSON correctness
// ===========================================================================
describe("Integration: JSON correctness", () => {
  it("preserves complex nested JSON structures through snapshot/restore cycle", async () => {
    const docId = await createFreshDocument("json-complex");

    const complexContent = {
      type: "doc",
      version: 42,
      isPublished: false,
      metadata: null,
      tags: ["alpha", "beta", "gamma"],
      blocks: [
        {
          type: "heading",
          level: 1,
          text: "Hello, 世界! 🌍",
          children: [],
        },
        {
          type: "paragraph",
          text: "This is a very long string that spans many characters to test that the database handles large text fields correctly. Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.",
          marks: [
            { type: "bold", from: 0, to: 10 },
            { type: "italic", from: 15, to: 25 },
          ],
        },
        {
          type: "table",
          rows: [
            [{ text: "Cell 1" }, { text: "Cell 2" }],
            [{ text: "数据" }, { text: "データ" }],
          ],
        },
        {
          type: "code",
          language: "typescript",
          content: 'const x: number = 42;\nconst y = "hello";\n',
        },
      ],
      emptyArray: [],
      emptyObject: {},
      nestedNumbers: {
        integer: 42,
        float: 3.14159,
        negative: -100,
        zero: 0,
        large: 999999999,
      },
      booleans: {
        trueVal: true,
        falseVal: false,
      },
      unicode: "こんにちは世界 🎉 Ñoño café résumé naïve",
    };

    await initContent(docId, complexContent);

    // Checkpoint V1
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Update to something different
    await updateContent(docId, 1, { simple: "replacement" });

    // Create V2
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 2,
    });

    // Restore V1
    const restoreResult = await versionService.restoreVersion(
      docId,
      1,
      editorUserId,
      { expectedRevision: 2 },
    );

    // Verify structural equality of the restored content
    expect(restoreResult.version.content).toEqual(complexContent);
    expect(restoreResult.content.content).toEqual(complexContent);

    // Verify directly from database
    const dbVersion = await prisma.documentVersion.findUnique({
      where: {
        documentId_versionNumber: { documentId: docId, versionNumber: 1 },
      },
    });
    expect(dbVersion!.content).toEqual(complexContent);

    // Verify the restored version (V3) in database
    const dbRestoredVersion = await prisma.documentVersion.findUnique({
      where: {
        documentId_versionNumber: { documentId: docId, versionNumber: 3 },
      },
    });
    expect(dbRestoredVersion!.content).toEqual(complexContent);

    // Verify current content in database
    const dbContent = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(dbContent!.content).toEqual(complexContent);
    // Longest multi-step flow in this file (2 checkpoints + content update + restore + 3 reads);
    // 60s matches the file's other long tests and leaves headroom on high-latency links.
  }, 60_000);
});

// ===========================================================================
// 18. Duplicate checkpoint behavior
// ===========================================================================
describe("Integration: Duplicate checkpoint behavior", () => {
  it("duplicate checkpoint returns isDuplicate: true without creating a new version", async () => {
    const docId = await createFreshDocument("dup-check");
    const content = { stable: true };
    await initContent(docId, content);

    // First checkpoint
    const first = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });
    expect(first.isDuplicate).toBe(false);
    expect(first.version.versionNumber).toBe(1);

    // Second checkpoint with same content (no update in between)
    const second = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });
    expect(second.isDuplicate).toBe(true);
    expect(second.version.versionNumber).toBe(1); // Returns existing version

    // Only one version in database
    const versions = await prisma.documentVersion.findMany({
      where: { documentId: docId },
    });
    expect(versions).toHaveLength(1);
  }, 30_000);

  it("new checkpoint is created after content changes even if it matches an older version", async () => {
    const docId = await createFreshDocument("dup-content-cycle");
    const contentA = { cycle: "A" };
    const contentB = { cycle: "B" };

    await initContent(docId, contentA);

    // V1 = A
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    // Update to B, V2 = B
    await updateContent(docId, 1, contentB);
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 2,
    });

    // Update back to A
    await updateContent(docId, 2, contentA);

    // V3 = A — NOT a duplicate because it's compared to the LATEST version (V2 = B)
    const result = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 3,
    });
    expect(result.isDuplicate).toBe(false);
    expect(result.version.versionNumber).toBe(3);
    expect(result.version.content).toEqual(contentA);
  }, 30_000);

  it("detects duplicate when current content has different key insertion order than latest version", async () => {
    const docId = await createFreshDocument("dup-key-order");

    // Original content with keys in order: a, b, nested.x, nested.y
    const contentOriginal = { a: 1, b: "two", nested: { x: true, y: [1, 2, 3] } };
    await initContent(docId, contentOriginal);

    // V1 checkpoint
    const first = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });
    expect(first.isDuplicate).toBe(false);
    expect(first.version.versionNumber).toBe(1);

    // Update current content to structurally identical JSON but with reversed key order
    // { nested: { y: [...], x: true }, b: "two", a: 1 }
    const contentReordered = { nested: { y: [1, 2, 3], x: true }, b: "two", a: 1 };
    await updateContent(docId, 1, contentReordered);

    // Attempt checkpoint — isJsonEqual should see these as structurally equal
    const second = await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 2,
    });
    expect(second.isDuplicate).toBe(true);
    expect(second.version.versionNumber).toBe(1); // Returns existing V1

    // No new version created in database
    const versions = await prisma.documentVersion.findMany({
      where: { documentId: docId },
    });
    expect(versions).toHaveLength(1);
  }, 30_000);
});

// ===========================================================================
// 19. Pagination / large history
// ===========================================================================
describe("Integration: Pagination / large history", () => {
  it("paginates correctly with no duplicates or missing versions", async () => {
    const docId = await createFreshDocument("pagination-large");
    await initContent(docId, { v: 1 });

    const totalVersions = 15;

    // Create 15 versions
    for (let i = 1; i <= totalVersions; i++) {
      await versionService.createVersion(docId, editorUserId, {
        expectedRevision: i,
      });
      if (i < totalVersions) {
        await updateContent(docId, i, { v: i + 1 });
      }
    }

    // Page through all versions with limit 5
    const page1 = await versionService.listVersions(docId, editorUserId, {
      limit: 5,
      offset: 0,
    });
    const page2 = await versionService.listVersions(docId, editorUserId, {
      limit: 5,
      offset: 5,
    });
    const page3 = await versionService.listVersions(docId, editorUserId, {
      limit: 5,
      offset: 10,
    });

    expect(page1).toHaveLength(5);
    expect(page2).toHaveLength(5);
    expect(page3).toHaveLength(5);

    // All pages combined should have all version numbers
    const allVersionNumbers = [
      ...page1.map((v) => v.versionNumber),
      ...page2.map((v) => v.versionNumber),
      ...page3.map((v) => v.versionNumber),
    ];

    // No duplicates
    const uniqueNumbers = [...new Set(allVersionNumbers)];
    expect(uniqueNumbers).toHaveLength(totalVersions);

    // All version numbers present (1..15)
    const sorted = [...uniqueNumbers].sort((a, b) => a - b);
    expect(sorted).toEqual(
      Array.from({ length: totalVersions }, (_, i) => i + 1),
    );

    // Each page is in descending order
    for (const page of [page1, page2, page3]) {
      for (let i = 1; i < page.length; i++) {
        expect(page[i - 1].versionNumber).toBeGreaterThan(
          page[i].versionNumber,
        );
      }
    }

    // Summaries should not contain content
    for (const page of [page1, page2, page3]) {
      for (const v of page) {
        expect(v).not.toHaveProperty("content");
      }
    }
    // 29 sequential transactions (15 createVersion + 14 updateContent): against the remote
    // Neon test database this exceeded 120s on network latency alone.
  }, 300_000);

  it("offset beyond total returns empty array", async () => {
    const docId = await createFreshDocument("pagination-beyond");
    await initContent(docId);
    await versionService.createVersion(docId, editorUserId, {
      expectedRevision: 1,
    });

    const result = await versionService.listVersions(docId, editorUserId, {
      limit: 10,
      offset: 100,
    });
    expect(result).toHaveLength(0);
  }, 30_000);
});

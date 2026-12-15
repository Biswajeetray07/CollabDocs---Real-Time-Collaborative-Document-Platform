import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentContentRepository } from "./document-content.repository.js";
import { DocumentVersionRepository } from "../document-versions/document-version.repository.js";
import { documentService } from "../documents/document.service.js";
import { documentContentService } from "./document-content.service.js";
import { documentVersionService } from "../document-versions/document-version.service.js";
import { NotFoundError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// Integration tests — Real PostgreSQL via the app's own Prisma client
// ---------------------------------------------------------------------------
// These tests run against the real database using the SAME PrismaClient
// instance that the repository uses. This avoids connection-pool contention
// that arises when two independent PrismaClient instances compete for
// connections on Neon's pooled PostgreSQL.
//
// Design:
// - Each test creates its OWN Document (and therefore its own DocumentContent).
// - No shared mutable state between tests — eliminates cleanup races.
// - beforeAll: create a shared User + Workspace (read-only fixtures).
// - afterAll: delete User + Workspace (cascades everything underneath).
// ---------------------------------------------------------------------------

const repository = new DocumentContentRepository();

// ---------------------------------------------------------------------------
// Shared read-only fixtures (never mutated by individual tests)
// ---------------------------------------------------------------------------
const TEST_PREFIX = "integ-dc-";
const TEST_USER_EMAIL = `${TEST_PREFIX}user@test.local`;
const TEST_USER_PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

let testUserId: string;
let testWorkspaceId: string;

// Track document IDs created by tests for cleanup
const createdDocumentIds: string[] = [];

// ---------------------------------------------------------------------------
// Helper: create a fresh Document for a single test
// ---------------------------------------------------------------------------
async function createFreshDocument(nameSuffix: string): Promise<string> {
  const doc = await prisma.document.create({
    data: {
      workspaceId: testWorkspaceId,
      name: `${TEST_PREFIX}doc-${nameSuffix}-${Date.now()}`,
      createdById: testUserId,
    },
  });
  createdDocumentIds.push(doc.id);
  return doc.id;
}

// ---------------------------------------------------------------------------
// Global setup / teardown
// ---------------------------------------------------------------------------
beforeAll(async () => {
  // Safety check: ensure target is a verified development/test database
  assertTestDatabaseSafety();

  // Clean up any leftover data from a previously interrupted run
  const leftoverUser = await prisma.user.findUnique({
    where: { email: TEST_USER_EMAIL },
  });
  if (leftoverUser) {
    // Cascade deletes Workspace → Document → DocumentContent
    await prisma.user.delete({ where: { id: leftoverUser.id } });
  }

  // 1. Create a test User
  const user = await prisma.user.create({
    data: {
      email: TEST_USER_EMAIL,
      passwordHash: TEST_USER_PASSWORD_HASH,
      name: "Integration Test User",
    },
  });
  testUserId = user.id;

  // 2. Create a test Workspace
  const workspace = await prisma.workspace.create({
    data: { name: `${TEST_PREFIX}workspace` },
  });
  testWorkspaceId = workspace.id;
}, 30_000);

afterAll(async () => {
  // Delete documents first (cascades DocumentContent), then workspace, then user.
  // One bulk deleteMany for the tracked documents (instead of one query per document);
  // deleteMany silently skips rows already deleted (e.g. cascade tests).
  await prisma.document.deleteMany({ where: { id: { in: createdDocumentIds } } });
  if (testWorkspaceId) {
    await prisma.workspace.deleteMany({ where: { id: testWorkspaceId } });
  }
  if (testUserId) {
    await prisma.user.deleteMany({ where: { id: testUserId } });
  }
}, 30_000);

// ===========================================================================
// 1. Real DocumentContent persistence
// ===========================================================================
describe("Integration: Real DocumentContent persistence", () => {
  it("getOrCreate lazily initializes content with revision 1 and empty object", async () => {
    const docId = await createFreshDocument("lazy-init");

    const record = await repository.getOrCreate(docId);

    expect(record.documentId).toBe(docId);
    expect(record.revision).toBe(1);
    expect(record.content).toEqual({});
    expect(record.id).toBeDefined();
    expect(record.createdAt).toBeInstanceOf(Date);
    expect(record.updatedAt).toBeInstanceOf(Date);
  }, 30_000);

  it("getOrCreate is idempotent — second call returns the same record", async () => {
    const docId = await createFreshDocument("idempotent");

    const first = await repository.getOrCreate(docId);
    const second = await repository.getOrCreate(docId);

    expect(second.id).toBe(first.id);
    expect(second.revision).toBe(first.revision);
    expect(second.content).toEqual(first.content);
  }, 30_000);

  it("findByDocumentId retrieves the persisted content", async () => {
    const docId = await createFreshDocument("find-by-id");
    await repository.getOrCreate(docId);

    const found = await repository.findByDocumentId(docId);

    expect(found).not.toBeNull();
    expect(found!.documentId).toBe(docId);
    expect(found!.revision).toBe(1);
  }, 30_000);

  it("findByDocumentId returns null for a document with no content", async () => {
    const docId = await createFreshDocument("no-content");

    const found = await repository.findByDocumentId(docId);

    expect(found).toBeNull();
  }, 30_000);

  it("persisted data is verified through a direct Prisma query", async () => {
    const docId = await createFreshDocument("direct-verify");
    await repository.getOrCreate(docId);

    // Direct database verification — bypasses the repository entirely
    const row = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });

    expect(row).not.toBeNull();
    expect(row!.documentId).toBe(docId);
    expect(row!.revision).toBe(1);
    expect(row!.content).toEqual({});
  }, 30_000);
});

// ===========================================================================
// 2. Real content update
// ===========================================================================
describe("Integration: Real content update", () => {
  it("updates content with the correct revision", async () => {
    const docId = await createFreshDocument("update-correct");
    await repository.getOrCreate(docId);

    const newContent = { type: "doc", body: [{ type: "paragraph", text: "Hello" }] };
    const result = await repository.updateWithRevision(docId, 1, newContent);

    expect(result.status).toBe("SUCCESS");
    if (result.status === "SUCCESS") {
      expect(result.data.content).toEqual(newContent);
      expect(result.data.revision).toBe(2);
    }
  }, 30_000);

  it("content actually changes in PostgreSQL after update", async () => {
    const docId = await createFreshDocument("pg-verify");
    await repository.getOrCreate(docId);
    const newContent = { updated: true, data: [1, 2, 3] };
    await repository.updateWithRevision(docId, 1, newContent);

    // Direct database verification
    const row = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });

    expect(row!.content).toEqual(newContent);
    expect(row!.revision).toBe(2);
  }, 30_000);

  it("revision increments atomically through sequential updates: 1 → 2 → 3", async () => {
    const docId = await createFreshDocument("sequential");
    await repository.getOrCreate(docId);

    // Update 1: revision 1 → 2
    const r1 = await repository.updateWithRevision(docId, 1, { v: 1 });
    expect(r1.status).toBe("SUCCESS");
    if (r1.status === "SUCCESS") expect(r1.data.revision).toBe(2);

    // Update 2: revision 2 → 3
    const r2 = await repository.updateWithRevision(docId, 2, { v: 2 });
    expect(r2.status).toBe("SUCCESS");
    if (r2.status === "SUCCESS") expect(r2.data.revision).toBe(3);

    // Verify final state in the database
    const row = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(row!.revision).toBe(3);
    expect(row!.content).toEqual({ v: 2 });
  }, 30_000);
});

// ===========================================================================
// 3. Optimistic Concurrency Control — two competing updates
// ===========================================================================
describe("Integration: Optimistic Concurrency Control", () => {
  it("exactly one of two concurrent updates with the same expected revision succeeds", async () => {
    // Dedicated document for this OCC test
    const docId = await createFreshDocument("occ");
    await repository.getOrCreate(docId);

    // Both updates believe the current revision is 1
    const [resultA, resultB] = await Promise.all([
      repository.updateWithRevision(docId, 1, { winner: "A" }),
      repository.updateWithRevision(docId, 1, { winner: "B" }),
    ]);

    // Exactly one must succeed and one must conflict
    const statuses = [resultA.status, resultB.status].sort();
    expect(statuses).toEqual(["CONFLICT", "SUCCESS"]);

    // Verify the database has exactly revision 2 (only one increment)
    const row = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(row!.revision).toBe(2);

    // The content must belong to whichever update won
    const successResult = resultA.status === "SUCCESS" ? resultA : resultB;
    if (successResult.status === "SUCCESS") {
      expect(row!.content).toEqual(successResult.data.content);
    }

    // The conflict result must report the correct current revision
    const conflictResult = resultA.status === "CONFLICT" ? resultA : resultB;
    if (conflictResult.status === "CONFLICT") {
      expect(conflictResult.currentRevision).toBe(2);
    }
  }, 30_000);
});

// ===========================================================================
// 4. Stale revision
// ===========================================================================
describe("Integration: Stale revision rejected", () => {
  it("update with an old revision is rejected as a conflict", async () => {
    const docId = await createFreshDocument("stale-reject");
    await repository.getOrCreate(docId);
    await repository.updateWithRevision(docId, 1, { v: "current" });

    // Attempt update with stale revision 1 (database is now at 2)
    const result = await repository.updateWithRevision(docId, 1, {
      v: "stale attempt",
    });

    expect(result.status).toBe("CONFLICT");
    if (result.status === "CONFLICT") {
      expect(result.currentRevision).toBe(2);
    }
  }, 30_000);

  it("existing content is not overwritten by a stale update", async () => {
    const docId = await createFreshDocument("stale-no-overwrite");
    await repository.getOrCreate(docId);
    const currentContent = { preserved: true };
    await repository.updateWithRevision(docId, 1, currentContent);

    // Stale update attempt — should NOT overwrite
    await repository.updateWithRevision(docId, 1, { overwritten: true });

    // Verify original content is preserved
    const row = await prisma.documentContent.findUnique({
      where: { documentId: docId },
    });
    expect(row!.content).toEqual(currentContent);
    expect(row!.revision).toBe(2);
  }, 30_000);

  it("NOT_FOUND is returned when content record does not exist", async () => {
    const docId = await createFreshDocument("no-content-update");

    // No getOrCreate — content does not exist
    const result = await repository.updateWithRevision(docId, 1, { data: "test" });

    expect(result.status).toBe("NOT_FOUND");
  }, 30_000);
});

// ===========================================================================
// 5. Document deletion cascade
// ===========================================================================
describe("Integration: Document deletion cascade", () => {
  it("deleting a Document automatically deletes its associated DocumentContent", async () => {
    // 1. Create a dedicated document
    const cascadeDocId = await createFreshDocument("cascade");

    // 2. Create content for it
    await repository.getOrCreate(cascadeDocId);

    // Verify content exists
    const beforeDelete = await prisma.documentContent.findUnique({
      where: { documentId: cascadeDocId },
    });
    expect(beforeDelete).not.toBeNull();

    // 3. Delete the Document (NOT DocumentContent)
    await prisma.document.delete({ where: { id: cascadeDocId } });

    // 4. Verify DocumentContent was cascade-deleted by PostgreSQL
    const afterDelete = await prisma.documentContent.findUnique({
      where: { documentId: cascadeDocId },
    });
    expect(afterDelete).toBeNull();

    // Remove from tracking since already deleted
    const idx = createdDocumentIds.indexOf(cascadeDocId);
    if (idx > -1) createdDocumentIds.splice(idx, 1);
  }, 30_000);

  it("deleting a Document with no content does not error", async () => {
    const emptyDocId = await createFreshDocument("cascade-empty");

    // No content created — delete should succeed
    await prisma.document.delete({ where: { id: emptyDocId } });

    const afterDelete = await prisma.document.findUnique({
      where: { id: emptyDocId },
    });
    expect(afterDelete).toBeNull();

    // Remove from tracking
    const idx = createdDocumentIds.indexOf(emptyDocId);
    if (idx > -1) createdDocumentIds.splice(idx, 1);
  }, 30_000);
});

// ===========================================================================
// 6. @unique constraint on documentId
// ===========================================================================
describe("Integration: documentId uniqueness constraint", () => {
  it("cannot create two DocumentContent rows for the same document", async () => {
    const docId = await createFreshDocument("unique-constraint");
    await repository.getOrCreate(docId);

    // Attempting a raw create with the same documentId must fail
    await expect(
      prisma.documentContent.create({
        data: {
          documentId: docId,
          content: { duplicate: true },
          revision: 1,
        },
      }),
    ).rejects.toThrow();
  }, 30_000);
});

// ===========================================================================
// 7. API-08: content writes advance the parent Document.updatedAt
// ===========================================================================
// Sequential (vitest runs a file's tests in order); each test uses its own document.
describe("Integration: content writes advance Document.updatedAt (API-08)", () => {
  const versionRepository = new DocumentVersionRepository();

  /** Guarantees a later millisecond timestamp than anything written before the call. */
  const tick = () => new Promise((resolve) => setTimeout(resolve, 20));

  async function readDocument(docId: string) {
    return prisma.document.findUniqueOrThrow({
      where: { id: docId },
      select: { name: true, createdAt: true, updatedAt: true },
    });
  }

  it("a successful content edit advances Document.updatedAt; createdAt and name are unchanged", async () => {
    const docId = await createFreshDocument("updated-at-edit");
    await repository.getOrCreate(docId);
    const before = await readDocument(docId);
    await tick();

    const result = await repository.updateWithRevision(docId, 1, { edited: true });

    expect(result.status).toBe("SUCCESS");
    const after = await readDocument(docId);
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    expect(after.createdAt).toEqual(before.createdAt);
    expect(after.name).toBe(before.name);
    // Document and content carry the same modification timestamp
    if (result.status === "SUCCESS") {
      expect(after.updatedAt).toEqual(result.data.updatedAt);
    }
  }, 30_000);

  it("a stale-revision update leaves Document.updatedAt unchanged", async () => {
    const docId = await createFreshDocument("updated-at-stale");
    await repository.getOrCreate(docId);
    const first = await repository.updateWithRevision(docId, 1, { v: 2 });
    expect(first.status).toBe("SUCCESS");
    const before = await readDocument(docId);
    await tick();

    const stale = await repository.updateWithRevision(docId, 1, { v: "stale" });

    expect(stale).toEqual({ status: "CONFLICT", currentRevision: 2 });
    const after = await readDocument(docId);
    expect(after.updatedAt).toEqual(before.updatedAt);
  }, 30_000);

  it("a successful version restore advances Document.updatedAt", async () => {
    const docId = await createFreshDocument("updated-at-restore");
    await repository.getOrCreate(docId);
    const snapshot = await versionRepository.createVersion(docId, { v: 1 }, testUserId);
    expect(snapshot.status).toBe("SUCCESS");
    const edit = await repository.updateWithRevision(docId, 1, { v: 2 });
    expect(edit.status).toBe("SUCCESS");
    const before = await readDocument(docId);
    await tick();

    const restored = await versionRepository.restoreVersion(docId, 1, 2, testUserId);

    expect(restored.status).toBe("SUCCESS");
    const after = await readDocument(docId);
    expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
    expect(after.createdAt).toEqual(before.createdAt);
    expect(after.name).toBe(before.name);
    if (restored.status === "SUCCESS") {
      expect(after.updatedAt).toEqual(restored.data.content.updatedAt);
    }
  }, 30_000);
});

// ===========================================================================
// 8. API-09: content is created with the document; GET is read-only
// ===========================================================================
// Sequential (vitest runs a file's tests in order); each test uses its own document. The
// service-level calls need the shared fixture user to be a workspace member; the membership is
// removed with the workspace in afterAll.
describe("Integration: content created with the document, read-only GET (API-09)", () => {
  beforeAll(async () => {
    await prisma.workspaceMembership.create({
      data: { workspaceId: testWorkspaceId, userId: testUserId, role: "OWNER" },
    });
  }, 30_000);

  async function createDocumentThroughService(nameSuffix: string): Promise<string> {
    const created = await documentService.createDocument(testWorkspaceId, testUserId, {
      name: `${TEST_PREFIX}svc-${nameSuffix}-${Date.now()}`,
    });
    createdDocumentIds.push(created.id);
    return created.id;
  }

  function contentRowCount(docId: string) {
    return prisma.documentContent.count({ where: { documentId: docId } });
  }

  it("DocumentService.createDocument creates the content row immediately: {} at revision 1", async () => {
    const docId = await createDocumentThroughService("created");

    const row = await prisma.documentContent.findUnique({ where: { documentId: docId } });

    expect(row).not.toBeNull();
    expect(row!.content).toEqual({});
    expect(row!.revision).toBe(1);
    expect(await contentRowCount(docId)).toBe(1);
  }, 30_000);

  it("PUT content succeeds immediately after creation, without a prior GET", async () => {
    const docId = await createDocumentThroughService("put-first");

    const updated = await documentContentService.updateContent(docId, testUserId, {
      content: { text: "first edit" },
      revision: 1,
    });

    expect(updated.revision).toBe(2);
    expect(updated.content).toEqual({ text: "first edit" });
  }, 30_000);

  it("creating a version immediately after creation succeeds", async () => {
    const docId = await createDocumentThroughService("version-first");

    const result = await documentVersionService.createVersion(docId, testUserId, {
      expectedRevision: 1,
    });

    expect(result.isDuplicate).toBe(false);
    expect(result.version.versionNumber).toBe(1);
  }, 30_000);

  it("GET on a document without a content row returns 404 and creates nothing", async () => {
    // Created directly, bypassing DocumentService, so it deliberately has no content row
    const docId = await createFreshDocument("no-content");
    expect(await contentRowCount(docId)).toBe(0);

    const promise = documentContentService.getContent(docId, testUserId);

    await expect(promise).rejects.toBeInstanceOf(NotFoundError);
    await expect(promise).rejects.toThrow("Document content not found");
    expect(await contentRowCount(docId)).toBe(0);
  }, 30_000);

  it("GET never overwrites or modifies existing content", async () => {
    const docId = await createDocumentThroughService("preserved");
    await documentContentService.updateContent(docId, testUserId, {
      content: { kept: true },
      revision: 1,
    });
    const before = await prisma.documentContent.findUniqueOrThrow({ where: { documentId: docId } });

    const first = await documentContentService.getContent(docId, testUserId);
    const second = await documentContentService.getContent(docId, testUserId);

    expect(first).toEqual(second);
    expect(first.content).toEqual({ kept: true });
    expect(first.revision).toBe(2);
    const after = await prisma.documentContent.findUniqueOrThrow({ where: { documentId: docId } });
    expect(after).toEqual(before);
    expect(await contentRowCount(docId)).toBe(1);
  }, 30_000);
});

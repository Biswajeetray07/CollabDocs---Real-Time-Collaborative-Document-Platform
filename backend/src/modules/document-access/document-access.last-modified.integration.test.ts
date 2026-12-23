import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentAccessService } from "./document-access.service.js";
import { DocumentService } from "../documents/document.service.js";
import { WorkspaceRole, DocumentRole } from "../../generated/prisma/client.js";
import { ForbiddenError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// lastModifiedById integration — Real PostgreSQL via the app's Prisma client.
// Real DocumentAccessService.setDocumentAccess (the only writer of overrides); nothing is
// mocked. Tests run sequentially (Vitest default within a file) and deliberately build on
// each other's state for the first document: create → update → update → no-op → rejected
// update → modifier account deleted.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-doc-lastmod-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const accessService = new DocumentAccessService();
const documentService = new DocumentService();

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

function findOverride(documentId: string, userId: string) {
  return prisma.documentAccess.findUnique({
    where: { documentId_userId: { documentId, userId } },
  });
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, documents and document_access rows.
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  // Users cascade the notifications they received.
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Seed ────────────────────────────────────────────────────────────────────

let workspaceId: string;
let owner: { id: string };
let admin: { id: string };
let secondAdmin: { id: string };
let editorSharer: { id: string }; // workspace EDITOR: may create increasing shares only
let target: { id: string }; // workspace VIEWER receiving the override
let documentId: string; // the chained document
let otherDocumentId: string; // used for remove-and-recreate

/** createdAt of the chained override, captured at creation. */
let originalCreatedAt: Date;

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();

  [owner, admin, secondAdmin, editorSharer, target] = await Promise.all([
    createUser("owner"),
    createUser("admin"),
    createUser("second-admin"),
    createUser("editor-sharer"),
    createUser("target"),
  ]);
  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  workspaceId = workspace.id;
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId, userId: owner.id, role: WorkspaceRole.OWNER },
      { workspaceId, userId: admin.id, role: WorkspaceRole.ADMIN },
      { workspaceId, userId: secondAdmin.id, role: WorkspaceRole.ADMIN },
      { workspaceId, userId: editorSharer.id, role: WorkspaceRole.EDITOR },
      { workspaceId, userId: target.id, role: WorkspaceRole.VIEWER },
    ],
  });
  const [doc, otherDoc] = await Promise.all([
    prisma.document.create({ data: { workspaceId, name: uniqueName("doc"), createdById: owner.id } }),
    prisma.document.create({ data: { workspaceId, name: uniqueName("other-doc"), createdById: owner.id } }),
  ]);
  documentId = doc.id;
  otherDocumentId = otherDoc.id;
}, 60_000);

afterAll(async () => {
  await deleteTestData();
}, 60_000);

describe("lastModifiedById on document access overrides — real PostgreSQL", { timeout: 60_000 }, () => {
  it("creation records the original sharer and leaves the modifier null", async () => {
    const dto = await accessService.setDocumentAccess(workspaceId, editorSharer.id, documentId, target.id, {
      role: DocumentRole.COMMENTER,
    });

    const row = await findOverride(documentId, target.id);
    expect(row).not.toBeNull();
    expect(row!.sharedById).toBe(editorSharer.id);
    expect(row!.lastModifiedById).toBeNull();
    expect(dto.sharedById).toBe(editorSharer.id);
    expect(dto.lastModifiedById).toBeNull();
    originalCreatedAt = row!.createdAt;
  });

  it("an update records the authenticated actor and preserves the original sharer and createdAt", async () => {
    const dto = await accessService.setDocumentAccess(workspaceId, admin.id, documentId, target.id, {
      role: DocumentRole.EDITOR,
    });

    const row = await findOverride(documentId, target.id);
    expect(row!.role).toBe(DocumentRole.EDITOR);
    expect(row!.lastModifiedById).toBe(admin.id);
    expect(row!.sharedById).toBe(editorSharer.id);
    expect(row!.createdAt).toEqual(originalCreatedAt);
    expect(row!.updatedAt.getTime()).toBeGreaterThan(originalCreatedAt.getTime());
    expect(dto.lastModifiedById).toBe(admin.id);
    expect(dto.sharedById).toBe(editorSharer.id);
  });

  it("a second actor's update replaces the modifier", async () => {
    await accessService.setDocumentAccess(workspaceId, secondAdmin.id, documentId, target.id, {
      role: DocumentRole.VIEWER,
    });

    const row = await findOverride(documentId, target.id);
    expect(row!.role).toBe(DocumentRole.VIEWER);
    expect(row!.lastModifiedById).toBe(secondAdmin.id);
    expect(row!.sharedById).toBe(editorSharer.id);
    expect(row!.createdAt).toEqual(originalCreatedAt);
  });

  it("requesting the same role changes neither the modifier nor updatedAt", async () => {
    const before = await findOverride(documentId, target.id);

    const dto = await accessService.setDocumentAccess(workspaceId, admin.id, documentId, target.id, {
      role: DocumentRole.VIEWER,
    });

    const after = await findOverride(documentId, target.id);
    expect(after!.lastModifiedById).toBe(secondAdmin.id);
    expect(after!.updatedAt).toEqual(before!.updatedAt);
    expect(dto.lastModifiedById).toBe(secondAdmin.id);
  });

  it("a rejected non-admin update writes no modifier", async () => {
    const before = await findOverride(documentId, target.id);

    await expect(
      accessService.setDocumentAccess(workspaceId, editorSharer.id, documentId, target.id, {
        role: DocumentRole.COMMENTER,
      }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const after = await findOverride(documentId, target.id);
    expect(after).toEqual(before);
  });

  it("Shared With Me keys and attribution are unchanged: sharedBy is the original sharer", async () => {
    const result = await documentService.getSharedWithMe(target.id, {
      page: 1,
      limit: 20,
      sortBy: "sharedAt",
      sortOrder: "desc",
    });
    const item = result.documents.find((d) => d.documentId === documentId)!;

    expect(item).toBeDefined();
    expect(Object.keys(item).sort()).toEqual(
      ["documentId", "name", "owner", "permission", "sharedAt", "sharedBy", "type", "updatedAt", "workspaceId"],
    );
    expect(item.sharedBy!.id).toBe(editorSharer.id);
    expect(item.sharedAt).toEqual(originalCreatedAt);
  });

  it("deleting the modifier's account sets the field to null without deleting the override", async () => {
    await prisma.user.delete({ where: { id: secondAdmin.id } });

    const row = await findOverride(documentId, target.id);
    expect(row).not.toBeNull();
    expect(row!.lastModifiedById).toBeNull();
    expect(row!.sharedById).toBe(editorSharer.id);
    expect(row!.role).toBe(DocumentRole.VIEWER);
  });

  it("removing and recreating an override records the new sharer and resets the modifier", async () => {
    await accessService.setDocumentAccess(workspaceId, editorSharer.id, otherDocumentId, target.id, {
      role: DocumentRole.COMMENTER,
    });
    await accessService.setDocumentAccess(workspaceId, admin.id, otherDocumentId, target.id, {
      role: DocumentRole.EDITOR,
    });
    expect((await findOverride(otherDocumentId, target.id))!.lastModifiedById).toBe(admin.id);

    // Removal itself is not under test here; delete the row directly.
    await prisma.documentAccess.delete({
      where: { documentId_userId: { documentId: otherDocumentId, userId: target.id } },
    });

    const dto = await accessService.setDocumentAccess(workspaceId, owner.id, otherDocumentId, target.id, {
      role: DocumentRole.COMMENTER,
    });

    const row = await findOverride(otherDocumentId, target.id);
    expect(row!.sharedById).toBe(owner.id);
    expect(row!.lastModifiedById).toBeNull();
    expect(dto.sharedById).toBe(owner.id);
    expect(dto.lastModifiedById).toBeNull();
  });
});

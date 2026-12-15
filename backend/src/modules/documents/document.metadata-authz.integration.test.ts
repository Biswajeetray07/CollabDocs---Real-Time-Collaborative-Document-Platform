import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentService } from "./document.service.js";
import { WorkspaceRole, DocumentRole } from "../../generated/prisma/client.js";
import { ForbiddenError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// AUTHZ-01 integration — Real PostgreSQL via the app's Prisma client.
// Real DocumentService + DocumentAccessService resolver; nothing is mocked.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-doc-authz-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const service = new DocumentService();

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

/**
 * A workspace with an OWNER, one actor at `actorRole` (optionally with a document-level
 * override on the seeded document), a folder, and a document that has content and a version.
 */
async function seed(actorRole: WorkspaceRole, overrideRole: DocumentRole | null) {
  const owner = await createUser("owner");
  const actor = await createUser("actor");
  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId: workspace.id, userId: owner.id, role: WorkspaceRole.OWNER },
      { workspaceId: workspace.id, userId: actor.id, role: actorRole },
    ],
  });
  const folder = await prisma.folder.create({
    data: { workspaceId: workspace.id, name: "Target", createdById: owner.id },
  });
  const document = await prisma.document.create({
    data: { workspaceId: workspace.id, name: "Original name", createdById: owner.id },
  });
  await prisma.documentContent.create({ data: { documentId: document.id, content: { text: "body" } } });
  await prisma.documentVersion.create({
    data: { documentId: document.id, versionNumber: 1, content: { text: "body" }, createdById: owner.id },
  });
  if (overrideRole) {
    await prisma.documentAccess.create({
      data: { documentId: document.id, userId: actor.id, role: overrideRole, sharedById: owner.id },
    });
  }
  return { owner, actor, workspace, folder, document };
}

async function documentState(documentId: string) {
  return {
    document: await prisma.document.findUnique({ where: { id: documentId } }),
    contentCount: await prisma.documentContent.count({ where: { documentId } }),
    versionCount: await prisma.documentVersion.count({ where: { documentId } }),
  };
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, folders, documents (content, versions, access).
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();
}, 30_000);

afterAll(async () => {
  await deleteTestData();
}, 30_000);

describe("Document metadata authorization — real PostgreSQL (AUTHZ-01)", { timeout: 30_000 }, () => {
  it("a workspace EDITOR restricted to document VIEWER cannot delete, rename or move; everything persists", async () => {
    const { actor, workspace, folder, document } = await seed(WorkspaceRole.EDITOR, DocumentRole.VIEWER);

    await expect(service.deleteDocument(workspace.id, actor.id, document.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    await expect(
      service.renameDocument(workspace.id, actor.id, document.id, { name: uniqueName("hijack") }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(
      service.moveDocument(workspace.id, actor.id, document.id, { folderId: folder.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);

    const state = await documentState(document.id);
    expect(state.document).not.toBeNull();
    expect(state.document!.name).toBe("Original name");
    expect(state.document!.folderId).toBeNull();
    expect(state.contentCount).toBe(1);
    expect(state.versionCount).toBe(1);
  });

  it("a workspace EDITOR restricted to document COMMENTER cannot delete; the document persists", async () => {
    const { actor, workspace, document } = await seed(WorkspaceRole.EDITOR, DocumentRole.COMMENTER);

    await expect(service.deleteDocument(workspace.id, actor.id, document.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    const state = await documentState(document.id);
    expect(state.document).not.toBeNull();
    expect(state.contentCount).toBe(1);
    expect(state.versionCount).toBe(1);
  });

  it("a workspace VIEWER with a document EDITOR grant can rename but cannot move or delete", async () => {
    const { actor, workspace, folder, document } = await seed(WorkspaceRole.VIEWER, DocumentRole.EDITOR);
    const newName = uniqueName("renamed");

    const renamed = await service.renameDocument(workspace.id, actor.id, document.id, { name: newName });
    expect(renamed.name).toBe(newName);

    await expect(
      service.moveDocument(workspace.id, actor.id, document.id, { folderId: folder.id }),
    ).rejects.toBeInstanceOf(ForbiddenError);
    await expect(service.deleteDocument(workspace.id, actor.id, document.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );

    const state = await documentState(document.id);
    expect(state.document!.name).toBe(newName);
    expect(state.document!.folderId).toBeNull();
    expect(state.contentCount).toBe(1);
    expect(state.versionCount).toBe(1);
  });

  it("a workspace EDITOR without an override can still move and delete (content and versions cascade)", async () => {
    const { actor, workspace, folder, document } = await seed(WorkspaceRole.EDITOR, null);

    const moved = await service.moveDocument(workspace.id, actor.id, document.id, { folderId: folder.id });
    expect(moved.folderId).toBe(folder.id);

    await expect(service.deleteDocument(workspace.id, actor.id, document.id)).resolves.toEqual({
      message: "Document deleted successfully",
    });

    const state = await documentState(document.id);
    expect(state.document).toBeNull();
    expect(state.contentCount).toBe(0);
    expect(state.versionCount).toBe(0);
  });

  it("an ADMIN with a dormant VIEWER override keeps full authority", async () => {
    const { actor, workspace, document } = await seed(WorkspaceRole.ADMIN, DocumentRole.VIEWER);

    await expect(service.deleteDocument(workspace.id, actor.id, document.id)).resolves.toEqual({
      message: "Document deleted successfully",
    });
    expect((await documentState(document.id)).document).toBeNull();
  });
});

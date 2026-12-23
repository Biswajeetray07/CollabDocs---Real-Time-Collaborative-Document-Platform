import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentService, DOCUMENT_NAME_TAKEN_MESSAGE } from "./document.service.js";
import { WorkspaceRole } from "../../generated/prisma/client.js";
import { ConflictError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// Unique document names per location — real PostgreSQL via the app's Prisma client.
// Covers the documents_workspace_*_lower_name_idx unique indexes and the service's 409s.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-doc-unique-name-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

const service = new DocumentService();

function uniqueName(label: string): string {
  return `${TEST_PREFIX}${label}-${randomUUID()}`;
}

/** A workspace with an EDITOR and two empty folders. */
async function seed() {
  const editor = await prisma.user.create({
    data: {
      email: `${uniqueName("editor")}@test.local`,
      name: "editor",
      passwordHash: PASSWORD_HASH,
      isEmailVerified: true,
      verifiedAt: new Date(),
    },
  });
  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  await prisma.workspaceMembership.create({
    data: { workspaceId: workspace.id, userId: editor.id, role: WorkspaceRole.EDITOR },
  });
  const folderA = await prisma.folder.create({
    data: { workspaceId: workspace.id, name: "A", createdById: editor.id },
  });
  const folderB = await prisma.folder.create({
    data: { workspaceId: workspace.id, name: "B", createdById: editor.id },
  });
  return { editor, workspace, folderA, folderB };
}

function rawDocument(workspaceId: string, createdById: string, name: string, folderId: string | null) {
  return prisma.document.create({ data: { workspaceId, createdById, name, folderId } });
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, folders and documents.
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();
}, 30_000);

afterAll(async () => {
  await deleteTestData();
}, 30_000);

describe("Unique document names per location — real PostgreSQL", { timeout: 30_000 }, () => {
  it("the database rejects a second root document with the same name, ignoring case and spaces", async () => {
    const { editor, workspace } = await seed();
    await rawDocument(workspace.id, editor.id, "Plan", null);

    await expect(rawDocument(workspace.id, editor.id, "  pLAN ", null)).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("the database rejects a second document with the same name in one folder", async () => {
    const { editor, workspace, folderA } = await seed();
    await rawDocument(workspace.id, editor.id, "Plan", folderA.id);

    await expect(rawDocument(workspace.id, editor.id, "PLAN", folderA.id)).rejects.toMatchObject({
      code: "P2002",
    });
  });

  it("the same name is allowed in different folders, at the root, and in another workspace", async () => {
    const { editor, workspace, folderA, folderB } = await seed();
    const other = await seed();

    await rawDocument(workspace.id, editor.id, "Plan", folderA.id);
    await rawDocument(workspace.id, editor.id, "Plan", folderB.id);
    await rawDocument(workspace.id, editor.id, "Plan", null);
    await rawDocument(other.workspace.id, other.editor.id, "Plan", null);

    expect(await prisma.document.count({ where: { workspaceId: workspace.id, name: "Plan" } })).toBe(3);
  });

  it("createDocument answers 409 for a taken name", async () => {
    const { editor, workspace } = await seed();
    await service.createDocument(workspace.id, editor.id, { name: "Plan" });

    const attempt = service.createDocument(workspace.id, editor.id, { name: "plan" });
    await expect(attempt).rejects.toBeInstanceOf(ConflictError);
    await expect(attempt).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);
  });

  it("_, % and \\ in a name are plain characters: similar names are free, the same name is taken", async () => {
    const { editor, workspace } = await seed();
    const create = (name: string) => service.createDocument(workspace.id, editor.id, { name });

    await create("Notes 1");
    await create("Notes_1");
    await create("100 percent");
    await create("100%");
    await create("Folder\\");

    for (const name of ["notes_1", "100%", "folder\\"]) {
      await expect(create(name)).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);
    }
    expect(await prisma.document.count({ where: { workspaceId: workspace.id } })).toBe(5);
  }, 60_000);

  it("two simultaneous creates with one name: exactly one succeeds, the other is a 409", async () => {
    const { editor, workspace } = await seed();

    const results = await Promise.allSettled([
      service.createDocument(workspace.id, editor.id, { name: "Race" }),
      service.createDocument(workspace.id, editor.id, { name: "Race" }),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const failure = results.find((result) => result.status === "rejected");
    expect(failure?.status === "rejected" && failure.reason).toBeInstanceOf(ConflictError);
    expect(await prisma.document.count({ where: { workspaceId: workspace.id } })).toBe(1);
  });

  it("renameDocument: 409 for another document's name, but a case-only change of its own name works", async () => {
    const { editor, workspace } = await seed();
    await service.createDocument(workspace.id, editor.id, { name: "Plan" });
    const notes = await service.createDocument(workspace.id, editor.id, { name: "notes" });

    await expect(
      service.renameDocument(workspace.id, editor.id, notes.id, { name: "PLAN" }),
    ).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);

    const renamed = await service.renameDocument(workspace.id, editor.id, notes.id, { name: "Notes" });
    expect(renamed.name).toBe("Notes");
  });

  it("moveDocument: 409 when the destination already has a document with that name; nothing moves", async () => {
    const { editor, workspace, folderA } = await seed();
    await service.createDocument(workspace.id, editor.id, { name: "Plan", folderId: folderA.id });
    const atRoot = await service.createDocument(workspace.id, editor.id, { name: "plan" });

    await expect(
      service.moveDocument(workspace.id, editor.id, atRoot.id, { folderId: folderA.id }),
    ).rejects.toThrow(DOCUMENT_NAME_TAKEN_MESSAGE);

    const stored = await prisma.document.findUnique({ where: { id: atRoot.id } });
    expect(stored?.folderId).toBeNull();
  });
});

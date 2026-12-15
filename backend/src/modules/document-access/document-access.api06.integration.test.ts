import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentAccessService } from "./document-access.service.js";
import { WorkspaceRole, DocumentRole } from "../../generated/prisma/client.js";
import { ForbiddenError, NotFoundError } from "../../errors/app.error.js";
import type { DocumentMemberAccessDTO } from "./document-access.dto.js";

// ---------------------------------------------------------------------------
// API-06 integration — Real PostgreSQL via the app's Prisma client.
// Real DocumentAccessService (resolver + access list + management rules); nothing is mocked.
// Tests in this file run sequentially (Vitest default within a file).
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-doc-api06-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";
const VIEW_DENIED_MESSAGE = "You do not have permission to view access for this document";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const service = new DocumentAccessService();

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

/** Members created at the same instant tie on createdAt, so compare lists by userId. */
function byUserId(rows: DocumentMemberAccessDTO[]): DocumentMemberAccessDTO[] {
  return [...rows].sort((a, b) => a.userId.localeCompare(b.userId));
}

/**
 * One workspace with every relevant actor shape on one document, plus a second workspace
 * whose document is used for the cross-workspace lookup.
 */
async function seed() {
  const [owner, admin, editor, grantedViewer, restrictedEditor, commenterViewer, plainViewer, outsider] =
    await Promise.all([
      createUser("owner"),
      createUser("admin"),
      createUser("editor"),
      createUser("granted-viewer"),
      createUser("restricted-editor"),
      createUser("commenter-viewer"),
      createUser("plain-viewer"),
      createUser("outsider"),
    ]);

  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  const otherWorkspace = await prisma.workspace.create({ data: { name: uniqueName("other-workspace") } });

  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId: workspace.id, userId: owner.id, role: WorkspaceRole.OWNER },
      { workspaceId: workspace.id, userId: admin.id, role: WorkspaceRole.ADMIN },
      { workspaceId: workspace.id, userId: editor.id, role: WorkspaceRole.EDITOR },
      { workspaceId: workspace.id, userId: grantedViewer.id, role: WorkspaceRole.VIEWER },
      { workspaceId: workspace.id, userId: restrictedEditor.id, role: WorkspaceRole.EDITOR },
      { workspaceId: workspace.id, userId: commenterViewer.id, role: WorkspaceRole.VIEWER },
      { workspaceId: workspace.id, userId: plainViewer.id, role: WorkspaceRole.VIEWER },
      { workspaceId: otherWorkspace.id, userId: outsider.id, role: WorkspaceRole.OWNER },
    ],
  });

  const document = await prisma.document.create({
    data: { workspaceId: workspace.id, name: "Shared plan", createdById: owner.id },
  });
  const otherDocument = await prisma.document.create({
    data: { workspaceId: otherWorkspace.id, name: "Elsewhere", createdById: outsider.id },
  });

  await prisma.documentAccess.createMany({
    data: [
      // Dormant: OWNER/ADMIN overrides must stay hidden
      { documentId: document.id, userId: owner.id, role: DocumentRole.VIEWER, sharedById: admin.id },
      { documentId: document.id, userId: admin.id, role: DocumentRole.COMMENTER, sharedById: owner.id },
      // Active
      { documentId: document.id, userId: grantedViewer.id, role: DocumentRole.EDITOR, sharedById: owner.id },
      { documentId: document.id, userId: restrictedEditor.id, role: DocumentRole.VIEWER, sharedById: owner.id },
      { documentId: document.id, userId: commenterViewer.id, role: DocumentRole.COMMENTER, sharedById: owner.id },
    ],
  });

  const row = (
    user: { id: string; email: string; name: string | null },
    workspaceRole: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER",
    documentRole: "VIEWER" | "COMMENTER" | "EDITOR" | null,
    effectiveAccess: "ADMINISTRATOR" | "VIEWER" | "COMMENTER" | "EDITOR",
    accessSource: "WORKSPACE" | "DOCUMENT",
  ): DocumentMemberAccessDTO => ({
    userId: user.id,
    email: user.email,
    name: user.name,
    workspaceRole,
    documentRole,
    effectiveAccess,
    accessSource,
  });

  const expectedRows = byUserId([
    row(owner, "OWNER", null, "ADMINISTRATOR", "WORKSPACE"),
    row(admin, "ADMIN", null, "ADMINISTRATOR", "WORKSPACE"),
    row(editor, "EDITOR", null, "EDITOR", "WORKSPACE"),
    row(grantedViewer, "VIEWER", "EDITOR", "EDITOR", "DOCUMENT"),
    row(restrictedEditor, "EDITOR", "VIEWER", "VIEWER", "DOCUMENT"),
    row(commenterViewer, "VIEWER", "COMMENTER", "COMMENTER", "DOCUMENT"),
    row(plainViewer, "VIEWER", null, "VIEWER", "WORKSPACE"),
  ]);

  return {
    owner,
    admin,
    editor,
    grantedViewer,
    restrictedEditor,
    commenterViewer,
    plainViewer,
    outsider,
    workspace,
    otherWorkspace,
    document,
    otherDocument,
    expectedRows,
  };
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, documents and document_access rows.
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

let data: Awaited<ReturnType<typeof seed>>;

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();
  data = await seed();
}, 60_000);

afterAll(async () => {
  await deleteTestData();
}, 60_000);

describe("Document access list visibility — real PostgreSQL (API-06)", { timeout: 60_000 }, () => {
  it("OWNER, ADMIN, inherited EDITOR and a VIEWER granted EDITOR all receive the exact same rows", async () => {
    for (const viewer of [data.owner, data.admin, data.editor, data.grantedViewer]) {
      const rows = await service.getDocumentAccess(data.workspace.id, viewer.id, data.document.id);
      expect(byUserId(rows)).toEqual(data.expectedRows);
    }
  });

  it("dormant OWNER/ADMIN overrides stay hidden in the list", async () => {
    const rows = await service.getDocumentAccess(data.workspace.id, data.editor.id, data.document.id);

    const ownerRow = rows.find((r) => r.userId === data.owner.id)!;
    const adminRow = rows.find((r) => r.userId === data.admin.id)!;
    for (const r of [ownerRow, adminRow]) {
      expect(r.documentRole).toBeNull();
      expect(r.effectiveAccess).toBe("ADMINISTRATOR");
      expect(r.accessSource).toBe("WORKSPACE");
    }
    // ...while the override rows really exist in the database
    expect(
      await prisma.documentAccess.count({
        where: { documentId: data.document.id, userId: { in: [data.owner.id, data.admin.id] } },
      }),
    ).toBe(2);
  });

  it("a restricted editor, a document COMMENTER and a plain VIEWER receive 403", async () => {
    for (const denied of [data.restrictedEditor, data.commenterViewer, data.plainViewer]) {
      const attempt = service.getDocumentAccess(data.workspace.id, denied.id, data.document.id);
      await expect(attempt).rejects.toBeInstanceOf(ForbiddenError);
      await expect(attempt).rejects.toThrow(VIEW_DENIED_MESSAGE);
    }
  });

  it("a non-member receives 404 Workspace not found", async () => {
    await expect(
      service.getDocumentAccess(data.workspace.id, data.outsider.id, data.document.id),
    ).rejects.toThrow("Workspace not found");
  });

  it("a document from another workspace returns 404 Document not found, for viewers and non-viewers alike", async () => {
    for (const member of [data.editor, data.plainViewer]) {
      const attempt = service.getDocumentAccess(data.workspace.id, member.id, data.otherDocument.id);
      await expect(attempt).rejects.toBeInstanceOf(NotFoundError);
      await expect(attempt).rejects.toThrow("Document not found");
    }
  });

  it("an editor who can list access still cannot remove or update an override", async () => {
    await expect(
      service.removeDocumentAccess(data.workspace.id, data.editor.id, data.document.id, data.restrictedEditor.id),
    ).rejects.toThrow("You do not have permission to manage document access in this workspace");

    await expect(
      service.setDocumentAccess(data.workspace.id, data.editor.id, data.document.id, data.restrictedEditor.id, {
        role: DocumentRole.COMMENTER,
      }),
    ).rejects.toThrow("Document editors cannot update existing document access permissions");

    const override = await prisma.documentAccess.findUnique({
      where: { documentId_userId: { documentId: data.document.id, userId: data.restrictedEditor.id } },
    });
    expect(override!.role).toBe(DocumentRole.VIEWER);
  });

  it("management for OWNER/ADMIN is unchanged: an ADMIN can still update an existing override", async () => {
    const updated = await service.setDocumentAccess(
      data.workspace.id,
      data.admin.id,
      data.document.id,
      data.restrictedEditor.id,
      { role: DocumentRole.COMMENTER },
    );
    expect(updated.role).toBe("COMMENTER");

    // The list reflects the change for every authorized viewer...
    const rows = await service.getDocumentAccess(data.workspace.id, data.editor.id, data.document.id);
    expect(rows.find((r) => r.userId === data.restrictedEditor.id)).toMatchObject({
      documentRole: "COMMENTER",
      effectiveAccess: "COMMENTER",
      accessSource: "DOCUMENT",
    });

    // ...and the still-restricted editor (now COMMENTER) still cannot view it.
    await expect(
      service.getDocumentAccess(data.workspace.id, data.restrictedEditor.id, data.document.id),
    ).rejects.toThrow(VIEW_DENIED_MESSAGE);
  });
});

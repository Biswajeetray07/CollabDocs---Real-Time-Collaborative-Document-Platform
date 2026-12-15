import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentService } from "./document.service.js";
import { DocumentAccessService } from "../document-access/document-access.service.js";
import { WorkspaceRole, DocumentRole } from "../../generated/prisma/client.js";
import { NotFoundError } from "../../errors/app.error.js";
import type { ListSharedWithMeQueryInput } from "./document.validator.js";

// ---------------------------------------------------------------------------
// API-10 integration — Real PostgreSQL via the app's Prisma client.
// Real DocumentService.getSharedWithMe and DocumentAccessService resolver; nothing is mocked.
// Roles are seeded/changed directly through Prisma (the role transitions themselves are not
// under test). Tests run sequentially (Vitest default within a file) and share one seed;
// the role-transition tests restore the roles they change.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-shared-api10-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const documentService = new DocumentService();
const accessService = new DocumentAccessService();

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
 * One workspace where the recipient holds `recipientRole` (or is not a member at all),
 * with a creator (document "owner"), a sharer, and one document carrying an override for
 * the recipient. Overrides are inserted directly, exactly as they exist after promotions,
 * demotions or (for the non-member case) legacy data.
 */
async function seedWorkspace(
  recipientId: string,
  label: string,
  recipientRole: WorkspaceRole | null,
  overrideRole: DocumentRole,
) {
  const [creator, sharer] = await Promise.all([
    createUser(`${label}-creator`),
    createUser(`${label}-sharer`),
  ]);
  const workspace = await prisma.workspace.create({ data: { name: uniqueName(`${label}-ws`) } });
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId: workspace.id, userId: creator.id, role: WorkspaceRole.OWNER },
      { workspaceId: workspace.id, userId: sharer.id, role: WorkspaceRole.ADMIN },
      ...(recipientRole ? [{ workspaceId: workspace.id, userId: recipientId, role: recipientRole }] : []),
    ],
  });
  const document = await prisma.document.create({
    data: { workspaceId: workspace.id, name: uniqueName(`${label}-doc`), createdById: creator.id },
  });
  const override = await prisma.documentAccess.create({
    data: { documentId: document.id, userId: recipientId, role: overrideRole, sharedById: sharer.id },
  });
  return { creator, sharer, workspace, document, override };
}

function setRecipientRole(workspaceId: string, userId: string, role: WorkspaceRole) {
  return prisma.workspaceMembership.update({
    where: { workspaceId_userId: { workspaceId, userId } },
    data: { role },
  });
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, documents and document_access rows.
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

type Seeded = Awaited<ReturnType<typeof seedWorkspace>>;
let recipientId: string;
let asEditor: Seeded; // workspace EDITOR restricted to VIEWER   → listed (VIEWER)
let asViewer: Seeded; // workspace VIEWER granted EDITOR         → listed (EDITOR)
let asOwner: Seeded; // workspace OWNER with dormant VIEWER      → hidden
let asAdmin: Seeded; // workspace ADMIN with dormant COMMENTER   → hidden
let asNonMember: Seeded; // stale override, no membership         → hidden

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();

  const recipient = await createUser("recipient");
  recipientId = recipient.id;
  [asEditor, asViewer, asOwner, asAdmin, asNonMember] = await Promise.all([
    seedWorkspace(recipientId, "editor", WorkspaceRole.EDITOR, DocumentRole.VIEWER),
    seedWorkspace(recipientId, "viewer", WorkspaceRole.VIEWER, DocumentRole.EDITOR),
    seedWorkspace(recipientId, "owner", WorkspaceRole.OWNER, DocumentRole.VIEWER),
    seedWorkspace(recipientId, "admin", WorkspaceRole.ADMIN, DocumentRole.COMMENTER),
    seedWorkspace(recipientId, "nonmember", null, DocumentRole.COMMENTER),
  ]);
}, 90_000);

afterAll(async () => {
  await deleteTestData();
}, 60_000);

/** A complete validated query (the schema's output type), with the route's defaults. */
function query(overrides: Partial<ListSharedWithMeQueryInput> = {}): ListSharedWithMeQueryInput {
  return { page: 1, limit: 20, sortBy: "sharedAt", sortOrder: "desc", ...overrides };
}

async function listedDocumentIds() {
  const result = await documentService.getSharedWithMe(recipientId, query());
  return { result, ids: result.documents.map((d) => d.documentId).sort() };
}

describe("Shared With Me lists only active overrides — real PostgreSQL (API-10)", { timeout: 60_000 }, () => {
  it("lists exactly the EDITOR/VIEWER-membership overrides, and counts only those", async () => {
    const { result, ids } = await listedDocumentIds();

    expect(ids).toEqual([asEditor.document.id, asViewer.document.id].sort());
    expect(result.total).toBe(2);
    expect(result.totalPages).toBe(1);
  });

  it("each listed permission equals the resolver's effective access; owner is the creator, sharedBy the sharer", async () => {
    const { result } = await listedDocumentIds();

    for (const seeded of [asEditor, asViewer]) {
      const item = result.documents.find((d) => d.documentId === seeded.document.id)!;
      const resolved = await accessService.resolveDocumentAccess(
        seeded.workspace.id,
        seeded.document.id,
        recipientId,
      );

      expect(item.permission).toBe(resolved.effectiveAccess);
      expect(item.permission).toBe(seeded.override.role);
      expect(item.workspaceId).toBe(seeded.workspace.id);
      expect(item.owner).toEqual({ id: seeded.creator.id, name: seeded.creator.name, email: seeded.creator.email });
      expect(item.sharedBy).toEqual({ id: seeded.sharer.id, name: seeded.sharer.name, email: seeded.sharer.email });
      expect(item.sharedAt).toEqual(seeded.override.createdAt);
    }
  });

  it("dormant OWNER/ADMIN overrides are not listed while the resolver grants ADMINISTRATOR", async () => {
    const { ids } = await listedDocumentIds();

    for (const seeded of [asOwner, asAdmin]) {
      expect(ids).not.toContain(seeded.document.id);
      const resolved = await accessService.resolveDocumentAccess(
        seeded.workspace.id,
        seeded.document.id,
        recipientId,
      );
      expect(resolved.effectiveAccess).toBe("ADMINISTRATOR");
    }
  });

  it("a stale override for a non-member never exposes the other workspace's document", async () => {
    const { ids } = await listedDocumentIds();
    expect(ids).not.toContain(asNonMember.document.id);

    await expect(
      accessService.resolveDocumentAccess(asNonMember.workspace.id, asNonMember.document.id, recipientId),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it("pagination totals and pages exclude dormant and stale overrides", async () => {
    const page1 = await documentService.getSharedWithMe(recipientId, query({ page: 1, limit: 1 }));
    const page2 = await documentService.getSharedWithMe(recipientId, query({ page: 2, limit: 1 }));
    const page3 = await documentService.getSharedWithMe(recipientId, query({ page: 3, limit: 1 }));

    expect(page1.total).toBe(2);
    expect(page1.totalPages).toBe(2);
    expect(page1.documents).toHaveLength(1);
    expect(page2.documents).toHaveLength(1);
    expect(page3.documents).toHaveLength(0);
    expect([page1.documents[0]!.documentId, page2.documents[0]!.documentId].sort()).toEqual(
      [asEditor.document.id, asViewer.document.id].sort(),
    );
  });

  it("search combines with the active-override filter", async () => {
    const dormant = await documentService.getSharedWithMe(recipientId, query({ search: asOwner.document.name }));
    expect(dormant.total).toBe(0);
    expect(dormant.documents).toEqual([]);

    const active = await documentService.getSharedWithMe(recipientId, query({ search: asViewer.document.name }));
    expect(active.total).toBe(1);
    expect(active.documents[0]!.documentId).toBe(asViewer.document.id);
  });

  it("promotion to ADMIN hides the entry; demotion back restores it with the original attribution", async () => {
    try {
      await setRecipientRole(asViewer.workspace.id, recipientId, WorkspaceRole.ADMIN);
      expect((await listedDocumentIds()).ids).not.toContain(asViewer.document.id);

      await setRecipientRole(asViewer.workspace.id, recipientId, WorkspaceRole.OWNER);
      expect((await listedDocumentIds()).ids).not.toContain(asViewer.document.id);
    } finally {
      await setRecipientRole(asViewer.workspace.id, recipientId, WorkspaceRole.VIEWER);
    }

    const { result } = await listedDocumentIds();
    const item = result.documents.find((d) => d.documentId === asViewer.document.id)!;
    expect(item).toBeDefined();
    expect(item.permission).toBe("EDITOR");
    expect(item.sharedBy!.id).toBe(asViewer.sharer.id);
    expect(item.sharedAt).toEqual(asViewer.override.createdAt);
  });

  it("an ADMIN demoted to EDITOR sees the reactivated override listed with its effective permission", async () => {
    try {
      await setRecipientRole(asAdmin.workspace.id, recipientId, WorkspaceRole.EDITOR);

      const { result } = await listedDocumentIds();
      const item = result.documents.find((d) => d.documentId === asAdmin.document.id)!;
      expect(item).toBeDefined();

      const resolved = await accessService.resolveDocumentAccess(
        asAdmin.workspace.id,
        asAdmin.document.id,
        recipientId,
      );
      expect(resolved.effectiveAccess).toBe("COMMENTER");
      expect(item.permission).toBe(resolved.effectiveAccess);
      expect(result.total).toBe(3);
    } finally {
      await setRecipientRole(asAdmin.workspace.id, recipientId, WorkspaceRole.ADMIN);
    }

    expect((await listedDocumentIds()).ids).not.toContain(asAdmin.document.id);
  });
});

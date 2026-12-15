import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { WorkspaceService } from "./workspace.service.js";
import { workspaceRepository } from "./workspace.repository.js";
import { commentRepository } from "../comments/comment.repository.js";
import {
  Prisma,
  WorkspaceRole,
  DocumentRole,
  NotificationEventType,
  CommentTargetType,
} from "../../generated/prisma/client.js";
import { ForbiddenError, NotFoundError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// Integration tests — Real PostgreSQL via the app's Prisma client.
// Real WorkspaceService and WorkspaceRepository; nothing is mocked.
// Every test builds its own users/workspaces under TEST_PREFIX.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-workspace-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const service = new WorkspaceService();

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
 * A workspace created through the real service by its OWNER, plus one ADMIN,
 * EDITOR and VIEWER member, and an unrelated outsider.
 */
async function createTeam(label: string) {
  const owner = await createUser(`${label}-owner`);
  const admin = await createUser(`${label}-admin`);
  const editor = await createUser(`${label}-editor`);
  const viewer = await createUser(`${label}-viewer`);
  const outsider = await createUser(`${label}-outsider`);

  const workspace = await service.createWorkspace(owner.id, { name: uniqueName(label) });
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId: workspace.id, userId: admin.id, role: WorkspaceRole.ADMIN },
      { workspaceId: workspace.id, userId: editor.id, role: WorkspaceRole.EDITOR },
      { workspaceId: workspace.id, userId: viewer.id, role: WorkspaceRole.VIEWER },
    ],
  });

  return { owner, admin, editor, viewer, outsider, workspace };
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade their memberships, folders, documents, invitations and chat;
  // users cascade their notifications and sessions.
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

describe("Workspace module — real PostgreSQL integration", { timeout: 30_000 }, () => {
  // ─── A. Creation ───────────────────────────────────────────────────────────

  it("creates the workspace and an OWNER membership for the creator, returning the OWNER DTO", async () => {
    const creator = await createUser("creator");
    const name = uniqueName("created");

    const result = await service.createWorkspace(creator.id, { name });

    const stored = await prisma.workspace.findUniqueOrThrow({ where: { id: result.id } });
    expect(stored.name).toBe(name);

    const memberships = await prisma.workspaceMembership.findMany({ where: { workspaceId: result.id } });
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ userId: creator.id, role: WorkspaceRole.OWNER });

    expect(result).toEqual({
      id: stored.id,
      name,
      role: WorkspaceRole.OWNER,
      createdAt: stored.createdAt,
      updatedAt: stored.updatedAt,
    });
  });

  // ─── B. Transaction rollback ───────────────────────────────────────────────

  it("rolls back the workspace when the OWNER membership cannot be created (invalid user FK)", async () => {
    const name = uniqueName("rollback");
    const nonexistentUserId = randomUUID();

    const attempt = service.createWorkspace(nonexistentUserId, { name });
    await expect(attempt).rejects.toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    await expect(attempt).rejects.toMatchObject({ code: "P2003" });

    expect(await prisma.workspace.count({ where: { name } })).toBe(0);
    expect(await prisma.workspaceMembership.count({ where: { userId: nonexistentUserId } })).toBe(0);
  });

  // ─── C. Listing & tenant isolation ─────────────────────────────────────────

  it("lists only each user's own workspaces with their roles; a user with none gets []", async () => {
    const alice = await createUser("alice");
    const bob = await createUser("bob");
    const loner = await createUser("loner");

    const aliceOwned = await service.createWorkspace(alice.id, { name: uniqueName("alice-owned") });
    const bobOwned = await service.createWorkspace(bob.id, { name: uniqueName("bob-owned") });
    const bobShared = await service.createWorkspace(bob.id, { name: uniqueName("bob-shared") });
    await prisma.workspaceMembership.create({
      data: { workspaceId: bobShared.id, userId: alice.id, role: WorkspaceRole.VIEWER },
    });

    const aliceList = await service.getUserWorkspaces(alice.id);
    const bobList = await service.getUserWorkspaces(bob.id);

    expect(new Map(aliceList.map((w) => [w.id, w.role]))).toEqual(
      new Map([
        [aliceOwned.id, WorkspaceRole.OWNER],
        [bobShared.id, WorkspaceRole.VIEWER],
      ]),
    );
    expect(aliceList.map((w) => w.id)).not.toContain(bobOwned.id);

    expect(new Map(bobList.map((w) => [w.id, w.role]))).toEqual(
      new Map([
        [bobOwned.id, WorkspaceRole.OWNER],
        [bobShared.id, WorkspaceRole.OWNER],
      ]),
    );
    expect(bobList.map((w) => w.id)).not.toContain(aliceOwned.id);

    expect(await service.getUserWorkspaces(loner.id)).toEqual([]);
  });

  // ─── D. Access ─────────────────────────────────────────────────────────────

  it("returns the detail with the caller's role and the real member count", async () => {
    const team = await createTeam("detail");

    const asOwner = await service.getWorkspaceById(team.workspace.id, team.owner.id);
    const asViewer = await service.getWorkspaceById(team.workspace.id, team.viewer.id);

    expect(asOwner).toMatchObject({ id: team.workspace.id, role: WorkspaceRole.OWNER, membersCount: 4 });
    expect(asViewer).toMatchObject({ id: team.workspace.id, role: WorkspaceRole.VIEWER, membersCount: 4 });
    expect(await prisma.workspaceMembership.count({ where: { workspaceId: team.workspace.id } })).toBe(4);
  });

  it("gives the same NotFoundError for a nonexistent workspace and another user's real workspace", async () => {
    const team = await createTeam("hidden");

    const missing = service.getWorkspaceById(randomUUID(), team.outsider.id);
    const foreign = service.getWorkspaceById(team.workspace.id, team.outsider.id);

    await expect(missing).rejects.toBeInstanceOf(NotFoundError);
    await expect(foreign).rejects.toBeInstanceOf(NotFoundError);
    await expect(missing).rejects.toThrow("Workspace not found");
    await expect(foreign).rejects.toThrow("Workspace not found");
  });

  // ─── E. Update authorization ───────────────────────────────────────────────

  it.each(["owner", "admin"] as const)("%s can rename the workspace and the name is persisted", async (who) => {
    const team = await createTeam(`rename-${who}`);
    const newName = uniqueName(`renamed-by-${who}`);

    const result = await service.updateWorkspace(team.workspace.id, team[who].id, { name: newName });

    expect(result.name).toBe(newName);
    expect(result.role).toBe(who === "owner" ? WorkspaceRole.OWNER : WorkspaceRole.ADMIN);
    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: team.workspace.id } })).name).toBe(newName);
  });

  it.each([
    ["editor", ForbiddenError],
    ["viewer", ForbiddenError],
    ["outsider", NotFoundError],
  ] as const)("%s cannot rename the workspace and the name stays unchanged", async (who, errorType) => {
    const team = await createTeam(`norename-${who}`);

    await expect(
      service.updateWorkspace(team.workspace.id, team[who].id, { name: uniqueName("hijacked") }),
    ).rejects.toBeInstanceOf(errorType);

    expect((await prisma.workspace.findUniqueOrThrow({ where: { id: team.workspace.id } })).name).toBe(
      team.workspace.name,
    );
  });

  // ─── F. Deletion authorization ─────────────────────────────────────────────

  it.each([
    ["admin", ForbiddenError],
    ["editor", ForbiddenError],
    ["viewer", ForbiddenError],
    ["outsider", NotFoundError],
  ] as const)("%s cannot delete the workspace and all its records stay intact", async (who, errorType) => {
    const team = await createTeam(`nodelete-${who}`);
    const folder = await prisma.folder.create({
      data: { workspaceId: team.workspace.id, name: "Kept", createdById: team.owner.id },
    });
    const document = await prisma.document.create({
      data: { workspaceId: team.workspace.id, folderId: folder.id, name: "Kept doc", createdById: team.owner.id },
    });

    await expect(service.deleteWorkspace(team.workspace.id, team[who].id)).rejects.toBeInstanceOf(errorType);

    expect(await prisma.workspace.count({ where: { id: team.workspace.id } })).toBe(1);
    expect(await prisma.workspaceMembership.count({ where: { workspaceId: team.workspace.id } })).toBe(4);
    expect(await prisma.folder.count({ where: { id: folder.id } })).toBe(1);
    expect(await prisma.document.count({ where: { id: document.id } })).toBe(1);
  });

  // ─── G. OWNER deletion & cascades ──────────────────────────────────────────

  it("OWNER deletion cascades workspace-owned records, removes their comments, and keeps notifications with workspaceId set to null", async () => {
    const team = await createTeam("cascade");
    const wsId = team.workspace.id;

    // Minimal representative related records
    const folder = await prisma.folder.create({
      data: { workspaceId: wsId, name: "Specs", createdById: team.owner.id },
    });
    const folderDoc = await prisma.document.create({
      data: { workspaceId: wsId, folderId: folder.id, name: "In folder", createdById: team.owner.id },
    });
    const rootDoc = await prisma.document.create({
      data: { workspaceId: wsId, name: "At root", createdById: team.owner.id },
    });
    const content = await prisma.documentContent.create({
      data: { documentId: rootDoc.id, content: { blocks: [] } },
    });
    const version = await prisma.documentVersion.create({
      data: { documentId: rootDoc.id, versionNumber: 1, content: { blocks: [] }, createdById: team.owner.id },
    });
    const access = await prisma.documentAccess.create({
      data: { documentId: rootDoc.id, userId: team.editor.id, role: DocumentRole.VIEWER, sharedById: team.owner.id },
    });
    const invitation = await prisma.workspaceInvitation.create({
      data: {
        workspaceId: wsId,
        inviterId: team.owner.id,
        inviteeId: null,
        inviteeEmail: `${uniqueName("invitee")}@test.local`,
        role: WorkspaceRole.EDITOR,
        expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      },
    });
    const chat = await prisma.workspaceChat.create({ data: { workspaceId: wsId } });
    const message = await prisma.workspaceChatMessage.create({
      data: { chatId: chat.id, senderId: team.owner.id, content: "hello", documentId: rootDoc.id },
    });
    const readState = await prisma.workspaceChatReadState.create({
      data: { chatId: chat.id, userId: team.editor.id, lastReadMessageId: message.id, lastReadAt: message.createdAt },
    });
    const workspaceNotification = await prisma.notification.create({
      data: {
        eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
        recipientId: team.viewer.id,
        actorId: team.owner.id,
        workspaceId: wsId,
        data: { workspaceName: team.workspace.name, role: "VIEWER", previousRole: "EDITOR" },
      },
    });
    const documentNotification = await prisma.notification.create({
      data: {
        eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
        recipientId: team.editor.id,
        actorId: team.owner.id,
        workspaceId: wsId,
        documentId: rootDoc.id,
        data: { documentTitle: "At root", workspaceName: team.workspace.name, role: "VIEWER" },
      },
    });

    // DATA-03: comments on the nested and the root document (no FK to documents)
    const [folderDocComment, rootDocComment] = await Promise.all([
      prisma.comment.create({
        data: { content: "on nested doc", authorId: team.editor.id, targetType: CommentTargetType.DOCUMENT, targetId: folderDoc.id },
      }),
      prisma.comment.create({
        data: { content: "on root doc", authorId: team.owner.id, targetType: CommentTargetType.DOCUMENT, targetId: rootDoc.id },
      }),
    ]);

    // Another workspace with its own document and comment must be untouched
    const otherWorkspace = await prisma.workspace.create({ data: { name: uniqueName("cascade-other") } });
    const otherDoc = await prisma.document.create({
      data: { workspaceId: otherWorkspace.id, name: "Elsewhere", createdById: team.owner.id },
    });
    const otherComment = await prisma.comment.create({
      data: { content: "other workspace", authorId: team.owner.id, targetType: CommentTargetType.DOCUMENT, targetId: otherDoc.id },
    });

    const result = await service.deleteWorkspace(wsId, team.owner.id);
    expect(result).toEqual({ message: "Workspace deleted successfully" });

    // Comments of the deleted workspace's documents are gone; the other workspace's comment remains
    expect(
      await prisma.comment.count({ where: { id: { in: [folderDocComment.id, rootDocComment.id] } } }),
    ).toBe(0);
    expect(await prisma.comment.findUnique({ where: { id: otherComment.id } })).not.toBeNull();
    expect(await prisma.workspace.count({ where: { id: otherWorkspace.id } })).toBe(1);
    expect(await prisma.document.count({ where: { id: otherDoc.id } })).toBe(1);

    // Workspace and everything configured to cascade from it are gone
    expect(await prisma.workspace.count({ where: { id: wsId } })).toBe(0);
    expect(await prisma.workspaceMembership.count({ where: { workspaceId: wsId } })).toBe(0);
    expect(await prisma.folder.count({ where: { id: folder.id } })).toBe(0);
    expect(await prisma.document.count({ where: { id: { in: [folderDoc.id, rootDoc.id] } } })).toBe(0);
    expect(await prisma.documentContent.count({ where: { id: content.id } })).toBe(0);
    expect(await prisma.documentVersion.count({ where: { id: version.id } })).toBe(0);
    expect(await prisma.documentAccess.count({ where: { id: access.id } })).toBe(0);
    expect(await prisma.workspaceInvitation.count({ where: { id: invitation.id } })).toBe(0);
    expect(await prisma.workspaceChat.count({ where: { id: chat.id } })).toBe(0);
    expect(await prisma.workspaceChatMessage.count({ where: { id: message.id } })).toBe(0);
    expect(await prisma.workspaceChatReadState.count({ where: { id: readState.id } })).toBe(0);

    // Notifications survive, detached (onDelete: SetNull on workspace and document)
    const survivingWorkspaceNotif = await prisma.notification.findUniqueOrThrow({
      where: { id: workspaceNotification.id },
    });
    expect(survivingWorkspaceNotif.workspaceId).toBeNull();
    const survivingDocumentNotif = await prisma.notification.findUniqueOrThrow({
      where: { id: documentNotification.id },
    });
    expect(survivingDocumentNotif.workspaceId).toBeNull();
    expect(survivingDocumentNotif.documentId).toBeNull();

    // Users are unaffected by workspace deletion
    expect(await prisma.user.count({ where: { id: { in: [team.owner.id, team.editor.id] } } })).toBe(2);
    // ~40 sequential round trips (seeding, the deletion's DATA-08 lock statements, assertions):
    // more than the file's 30s default on the remote test database.
  }, 90_000);

  it("a failed workspace deletion rolls back the comment cleanup (same transaction)", async () => {
    const team = await createTeam("rollback");
    const wsId = team.workspace.id;
    const doc = await prisma.document.create({
      data: { workspaceId: wsId, name: "Kept", createdById: team.owner.id },
    });
    const comment = await prisma.comment.create({
      data: { content: "must survive", authorId: team.owner.id, targetType: CommentTargetType.DOCUMENT, targetId: doc.id },
    });

    // Observe the REAL comment cleanup (no replacement), then fail the workspace delete after it.
    const cleanupSpy = vi.spyOn(commentRepository, "deleteByWorkspaceDocuments");
    const failure = new Error("simulated workspace delete failure");
    const deleteSpy = vi.spyOn(workspaceRepository, "deleteWorkspace").mockRejectedValueOnce(failure);
    try {
      await expect(service.deleteWorkspace(wsId, team.owner.id)).rejects.toBe(failure);

      // The cleanup really ran inside the transaction and deleted the comment there...
      expect(cleanupSpy).toHaveBeenCalledOnce();
      expect(await cleanupSpy.mock.results[0]!.value).toBe(1);
    } finally {
      cleanupSpy.mockRestore();
      deleteSpy.mockRestore();
    }

    // ...but it was rolled back with the transaction: nothing was removed
    expect(await prisma.comment.findUnique({ where: { id: comment.id } })).not.toBeNull();
    expect(await prisma.workspace.count({ where: { id: wsId } })).toBe(1);
    expect(await prisma.document.count({ where: { id: doc.id } })).toBe(1);
  });
});

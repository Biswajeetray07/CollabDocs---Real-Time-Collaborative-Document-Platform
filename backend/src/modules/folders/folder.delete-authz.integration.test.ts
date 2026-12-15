import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { FolderService } from "./folder.service.js";
import { DocumentService } from "../documents/document.service.js";
import {
  Prisma,
  WorkspaceRole,
  DocumentRole,
  CommentTargetType,
  NotificationEventType,
} from "../../generated/prisma/client.js";
import { ForbiddenError, NotFoundError, ConflictError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// DATA-04 integration — Real PostgreSQL via the app's Prisma client.
// Real FolderService / DocumentService / DocumentAccessService; nothing is mocked.
// Tests in this file run sequentially (Vitest default within a file); each test seeds its
// own uniquely named workspace and users.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-folder-delete-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";
const RESTRICTED_MESSAGE =
  "You do not have permission to delete one or more documents in this folder";

// ─── Seeding ─────────────────────────────────────────────────────────────────

const folderService = new FolderService();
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

function createFolderRow(workspaceId: string, name: string, parentFolderId: string | null, createdById: string) {
  return prisma.folder.create({ data: { workspaceId, name, parentFolderId, createdById } });
}

/** A document with content, one version and one comment. */
async function createDocumentWithData(
  workspaceId: string,
  folderId: string | null,
  createdById: string,
  commenterId: string,
) {
  const document = await prisma.document.create({
    data: { workspaceId, folderId, name: uniqueName("doc"), createdById },
  });
  await Promise.all([
    prisma.documentContent.create({ data: { documentId: document.id, content: { text: "body" } } }),
    prisma.documentVersion.create({
      data: { documentId: document.id, versionNumber: 1, content: { text: "body" }, createdById },
    }),
    prisma.comment.create({
      data: {
        content: "a comment",
        authorId: commenterId,
        targetType: CommentTargetType.DOCUMENT,
        targetId: document.id,
      },
    }),
  ]);
  return document;
}

/**
 * Workspace with OWNER `owner`, `actor` at `actorRole` and EDITOR `other`, plus a tree
 * root → child → grandchild with one document (content, version, comment) at each level.
 */
async function seedTree(actorRole: WorkspaceRole) {
  const [owner, actor, other] = await Promise.all([
    createUser("owner"),
    createUser("actor"),
    createUser("other"),
  ]);
  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId: workspace.id, userId: owner.id, role: WorkspaceRole.OWNER },
      { workspaceId: workspace.id, userId: actor.id, role: actorRole },
      { workspaceId: workspace.id, userId: other.id, role: WorkspaceRole.EDITOR },
    ],
  });

  const root = await createFolderRow(workspace.id, "root", null, owner.id);
  const child = await createFolderRow(workspace.id, "child", root.id, owner.id);
  const grandchild = await createFolderRow(workspace.id, "grandchild", child.id, owner.id);

  const [docRoot, docChild, docDeep] = await Promise.all([
    createDocumentWithData(workspace.id, root.id, owner.id, other.id),
    createDocumentWithData(workspace.id, child.id, owner.id, other.id),
    createDocumentWithData(workspace.id, grandchild.id, owner.id, other.id),
  ]);

  return {
    owner,
    actor,
    other,
    workspace,
    root,
    child,
    grandchild,
    docRoot,
    docChild,
    docDeep,
    folderIds: [root.id, child.id, grandchild.id],
    documentIds: [docRoot.id, docChild.id, docDeep.id],
  };
}

function addOverride(documentId: string, userId: string, role: DocumentRole, sharedById: string) {
  return prisma.documentAccess.create({ data: { documentId, userId, role, sharedById } });
}

/** Row counts of everything a folder deletion can remove. */
async function snapshot(folderIds: string[], documentIds: string[]) {
  const [folders, documents, contents, versions, overrides, comments] = await Promise.all([
    prisma.folder.count({ where: { id: { in: folderIds } } }),
    prisma.document.count({ where: { id: { in: documentIds } } }),
    prisma.documentContent.count({ where: { documentId: { in: documentIds } } }),
    prisma.documentVersion.count({ where: { documentId: { in: documentIds } } }),
    prisma.documentAccess.count({ where: { documentId: { in: documentIds } } }),
    prisma.comment.count({
      where: { targetType: CommentTargetType.DOCUMENT, targetId: { in: documentIds } },
    }),
  ]);
  return { folders, documents, contents, versions, overrides, comments };
}

// ─── Lock helpers (same approach as the AUTHZ-02 integration test) ───────────

/** Opens pool connections up front so concurrent transactions never wait on a new connection. */
async function warmConnectionPool(connections = 6): Promise<void> {
  await Promise.all(Array.from({ length: connections }, () => prisma.$queryRaw`SELECT 1`));
}

/** Tracks whether a promise has settled, without consuming its result. */
function trackSettlement(promise: Promise<unknown>) {
  const state = { settled: false };
  promise.then(
    () => {
      state.settled = true;
    },
    () => {
      state.settled = true;
    },
  );
  return state;
}

/**
 * Polls PostgreSQL until at least `expected` backends are waiting on locks held by
 * `blockerPid` (pg_blocking_pids). Fails fast if any tracked operation settles first.
 */
async function waitUntilBlockedBy(
  blockerPid: number,
  operations: { settled: boolean }[],
  expected = 1,
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (operations.some((op) => op.settled)) {
      throw new Error("An operation settled without ever blocking on the held lock");
    }
    const rows = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting
      FROM pg_stat_activity
      WHERE ${blockerPid}::int = ANY(pg_blocking_pids(pid))
    `;
    if ((rows[0]?.waiting ?? 0) >= expected) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${expected} operation(s) to block on the held lock`);
}

/**
 * Opens a transaction that runs `work` (taking whatever locks it takes), then holds it open
 * until `release()`. `locked` resolves with the backend PID once `work` is done, and rejects
 * if the transaction fails first.
 */
function holdTransaction(work: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let markLocked!: (pid: number) => void;
  let failLocked!: (error: unknown) => void;
  const locked = new Promise<number>((resolve, reject) => {
    markLocked = resolve;
    failLocked = reject;
  });

  const done = prisma.$transaction(
    async (tx) => {
      const pidRows = await tx.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid`;
      const pid = pidRows[0]!.pid;
      await work(tx);
      markLocked(pid);
      await gate;
    },
    { timeout: 30_000, maxWait: 15_000 },
  );
  done.catch(failLocked);

  return { locked, release, done };
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, folders, documents (content, versions, access), chats.
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  // Users cascade the comments they authored and the notifications they received.
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();
}, 60_000);

afterAll(async () => {
  await deleteTestData();
}, 60_000);

describe("Folder deletion authorization — real PostgreSQL (DATA-04)", { timeout: 90_000 }, () => {
  it("a restricted document deep in the tree causes 403 and nothing is deleted", async () => {
    const seed = await seedTree(WorkspaceRole.EDITOR);
    await addOverride(seed.docDeep.id, seed.actor.id, DocumentRole.VIEWER, seed.owner.id);
    await addOverride(seed.docChild.id, seed.other.id, DocumentRole.COMMENTER, seed.owner.id);
    const before = await snapshot(seed.folderIds, seed.documentIds);
    expect(before).toEqual({ folders: 3, documents: 3, contents: 3, versions: 3, overrides: 2, comments: 3 });

    const attempt = folderService.deleteFolder(seed.workspace.id, seed.actor.id, seed.root.id);
    await expect(attempt).rejects.toBeInstanceOf(ForbiddenError);
    await expect(attempt).rejects.toThrow(RESTRICTED_MESSAGE);

    expect(await snapshot(seed.folderIds, seed.documentIds)).toEqual(before);
  });

  it("an authorized nested deletion removes the subtree and all document data, including comments; notifications and chat messages survive unlinked", async () => {
    const seed = await seedTree(WorkspaceRole.EDITOR);
    // Overrides that do not restrict the actor: their own EDITOR grant and another user's VIEWER.
    await addOverride(seed.docChild.id, seed.actor.id, DocumentRole.EDITOR, seed.owner.id);
    await addOverride(seed.docDeep.id, seed.other.id, DocumentRole.VIEWER, seed.owner.id);

    // Outside the subtree: must survive untouched.
    const sibling = await createFolderRow(seed.workspace.id, "sibling", null, seed.owner.id);
    const siblingDoc = await createDocumentWithData(seed.workspace.id, sibling.id, seed.owner.id, seed.other.id);

    const notification = await prisma.notification.create({
      data: {
        eventType: NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED,
        recipientId: seed.other.id,
        actorId: seed.owner.id,
        workspaceId: seed.workspace.id,
        documentId: seed.docDeep.id,
        data: { documentTitle: "Deep", workspaceName: "WS", role: "VIEWER" },
      },
    });
    const chat = await prisma.workspaceChat.create({ data: { workspaceId: seed.workspace.id } });
    const chatMessage = await prisma.workspaceChatMessage.create({
      data: { chatId: chat.id, senderId: seed.owner.id, content: "see doc", documentId: seed.docChild.id },
    });

    await expect(
      folderService.deleteFolder(seed.workspace.id, seed.actor.id, seed.root.id),
    ).resolves.toEqual({ message: "Folder deleted successfully" });

    expect(await snapshot(seed.folderIds, seed.documentIds)).toEqual({
      folders: 0,
      documents: 0,
      contents: 0,
      versions: 0,
      overrides: 0,
      comments: 0,
    });
    expect(await snapshot([sibling.id], [siblingDoc.id])).toEqual({
      folders: 1,
      documents: 1,
      contents: 1,
      versions: 1,
      overrides: 0,
      comments: 1,
    });

    const survivingNotification = await prisma.notification.findUnique({ where: { id: notification.id } });
    expect(survivingNotification).not.toBeNull();
    expect(survivingNotification!.documentId).toBeNull();

    const survivingMessage = await prisma.workspaceChatMessage.findUnique({ where: { id: chatMessage.id } });
    expect(survivingMessage).not.toBeNull();
    expect(survivingMessage!.documentId).toBeNull();
  });

  it("a workspace VIEWER with a document EDITOR override cannot delete the folder", async () => {
    const seed = await seedTree(WorkspaceRole.VIEWER);
    await Promise.all(
      seed.documentIds.map((id) => addOverride(id, seed.actor.id, DocumentRole.EDITOR, seed.owner.id)),
    );
    const before = await snapshot(seed.folderIds, seed.documentIds);

    await expect(
      folderService.deleteFolder(seed.workspace.id, seed.actor.id, seed.root.id),
    ).rejects.toThrow("You do not have permission to modify folders in this workspace");

    expect(await snapshot(seed.folderIds, seed.documentIds)).toEqual(before);
  });

  it.each([WorkspaceRole.OWNER, WorkspaceRole.ADMIN])(
    "a workspace %s can delete a folder whose documents have mixed overrides",
    async (actorRole) => {
      const seed = await seedTree(actorRole);
      // Dormant overrides on the actor plus a restriction on another member.
      await addOverride(seed.docRoot.id, seed.actor.id, DocumentRole.VIEWER, seed.owner.id);
      await addOverride(seed.docChild.id, seed.actor.id, DocumentRole.COMMENTER, seed.owner.id);
      await addOverride(seed.docDeep.id, seed.other.id, DocumentRole.VIEWER, seed.owner.id);

      await expect(
        folderService.deleteFolder(seed.workspace.id, seed.actor.id, seed.root.id),
      ).resolves.toEqual({ message: "Folder deleted successfully" });

      const after = await snapshot(seed.folderIds, seed.documentIds);
      expect(after.folders).toBe(0);
      expect(after.documents).toBe(0);
      expect(after.comments).toBe(0);
    },
  );

  // ─── Concurrency ───────────────────────────────────────────────────────────

  it("waits for a concurrent removal holding the actor's membership lock, then 404s without deleting", async () => {
    const seed = await seedTree(WorkspaceRole.EDITOR);
    const before = await snapshot(seed.folderIds, seed.documentIds);
    await warmConnectionPool();

    // Simulates removeMember on the actor: lock the membership row, delete it, uncommitted.
    const blocker = holdTransaction(async (tx) => {
      await tx.$queryRaw`
        SELECT id FROM "workspace_memberships"
        WHERE "workspaceId" = ${seed.workspace.id} AND "userId" = ${seed.actor.id}
        FOR UPDATE
      `;
      await tx.workspaceMembership.delete({
        where: { workspaceId_userId: { workspaceId: seed.workspace.id, userId: seed.actor.id } },
      });
    });
    const blockerPid = await blocker.locked;

    const deletion = folderService.deleteFolder(seed.workspace.id, seed.actor.id, seed.root.id);
    deletion.catch(() => undefined);
    const state = trackSettlement(deletion);

    try {
      await waitUntilBlockedBy(blockerPid, [state]);
      expect(state.settled).toBe(false);
    } finally {
      blocker.release();
    }
    await blocker.done;

    await expect(deletion).rejects.toBeInstanceOf(NotFoundError);
    await expect(deletion).rejects.toThrow("Workspace not found");
    expect(await snapshot(seed.folderIds, seed.documentIds)).toEqual(before);
  });

  it("waits for an in-flight document insert into a descendant, then sees it: a restricted newcomer causes 403", async () => {
    const seed = await seedTree(WorkspaceRole.EDITOR);
    await warmConnectionPool();

    // Uncommitted: a new document in the grandchild (FK check holds FOR KEY SHARE on that folder)
    // with a VIEWER restriction for the actor.
    let newDocumentId = "";
    const blocker = holdTransaction(async (tx) => {
      const created = await tx.document.create({
        data: {
          workspaceId: seed.workspace.id,
          folderId: seed.grandchild.id,
          name: uniqueName("late-doc"),
          createdById: seed.owner.id,
        },
      });
      newDocumentId = created.id;
      await tx.documentAccess.create({
        data: { documentId: created.id, userId: seed.actor.id, role: DocumentRole.VIEWER, sharedById: seed.owner.id },
      });
    });
    const blockerPid = await blocker.locked;

    const deletion = folderService.deleteFolder(seed.workspace.id, seed.actor.id, seed.root.id);
    deletion.catch(() => undefined);
    const state = trackSettlement(deletion);

    try {
      // Proven by PostgreSQL: the folder lock waits on the insert's FK KEY SHARE lock.
      await waitUntilBlockedBy(blockerPid, [state]);
      expect(state.settled).toBe(false);
    } finally {
      blocker.release();
    }
    await blocker.done;

    await expect(deletion).rejects.toThrow(RESTRICTED_MESSAGE);
    const allDocuments = [...seed.documentIds, newDocumentId];
    const after = await snapshot(seed.folderIds, allDocuments);
    expect(after.folders).toBe(3);
    expect(after.documents).toBe(4);
    expect(after.comments).toBe(3);
  });

  it("returns 409 when a subfolder committed into the subtree after discovery but before locking", async () => {
    const seed = await seedTree(WorkspaceRole.EDITOR);
    await warmConnectionPool();

    // Uncommitted: a new folder under the grandchild (FK check holds FOR KEY SHARE on it).
    let lateFolderId = "";
    const blocker = holdTransaction(async (tx) => {
      const created = await tx.folder.create({
        data: {
          workspaceId: seed.workspace.id,
          name: "late-folder",
          parentFolderId: seed.grandchild.id,
          createdById: seed.owner.id,
        },
      });
      lateFolderId = created.id;
    });
    const blockerPid = await blocker.locked;

    // Discovery cannot see the uncommitted folder; the lock then waits for its commit.
    const deletion = folderService.deleteFolder(seed.workspace.id, seed.actor.id, seed.root.id);
    deletion.catch(() => undefined);
    const state = trackSettlement(deletion);

    try {
      await waitUntilBlockedBy(blockerPid, [state]);
      expect(state.settled).toBe(false);
    } finally {
      blocker.release();
    }
    await blocker.done;

    await expect(deletion).rejects.toBeInstanceOf(ConflictError);
    const after = await snapshot([...seed.folderIds, lateFolderId], seed.documentIds);
    expect(after.folders).toBe(4);
    expect(after.documents).toBe(3);
    expect(after.comments).toBe(3);
  });

  it("creation/moves into a folder whose deletion holds its lock wait, then fail with 404 (P2003 mapping)", async () => {
    const seed = await seedTree(WorkspaceRole.EDITOR);
    await warmConnectionPool();

    // Simulates deleteFolder's critical section on the grandchild: lock it, delete it, uncommitted.
    const blocker = holdTransaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "folders" WHERE id = ${seed.grandchild.id} FOR UPDATE`;
      await tx.folder.delete({ where: { id: seed.grandchild.id } });
    });
    const blockerPid = await blocker.locked;

    // Each passes its pre-check (the delete is uncommitted), then its FK check blocks.
    const createDoc = documentService.createDocument(seed.workspace.id, seed.actor.id, {
      name: uniqueName("into-deleted"),
      folderId: seed.grandchild.id,
    });
    const createSubfolder = folderService.createFolder(seed.workspace.id, seed.actor.id, {
      name: "into-deleted",
      parentFolderId: seed.grandchild.id,
    });
    const moveDoc = documentService.moveDocument(seed.workspace.id, seed.actor.id, seed.docRoot.id, {
      folderId: seed.grandchild.id,
    });
    const operations = [createDoc, createSubfolder, moveDoc];
    operations.forEach((op) => op.catch(() => undefined));
    const states = operations.map(trackSettlement);

    try {
      await waitUntilBlockedBy(blockerPid, states, 3);
      expect(states.every((s) => !s.settled)).toBe(true);
    } finally {
      blocker.release();
    }
    await blocker.done;

    await expect(createDoc).rejects.toBeInstanceOf(NotFoundError);
    await expect(createDoc).rejects.toThrow("Folder not found");
    await expect(createSubfolder).rejects.toBeInstanceOf(NotFoundError);
    await expect(createSubfolder).rejects.toThrow("Parent folder not found");
    await expect(moveDoc).rejects.toBeInstanceOf(NotFoundError);
    await expect(moveDoc).rejects.toThrow("Folder not found");

    // The moved document stayed where it was.
    const docRoot = await prisma.document.findUnique({ where: { id: seed.docRoot.id } });
    expect(docRoot!.folderId).toBe(seed.root.id);
  });
});

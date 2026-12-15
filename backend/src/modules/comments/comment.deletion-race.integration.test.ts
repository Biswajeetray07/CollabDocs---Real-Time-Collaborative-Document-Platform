import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { CommentService } from "./comment.service.js";
import { commentRepository } from "./comment.repository.js";
import { DocumentService } from "../documents/document.service.js";
import { documentRepository } from "../documents/document.repository.js";
import { FolderService } from "../folders/folder.service.js";
import { WorkspaceService } from "../workspace/workspace.service.js";
import { workspaceRepository } from "../workspace/workspace.repository.js";
import { MembershipService } from "../memberships/membership.service.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { WorkspaceInvitationService } from "../workspace-invitations/workspace-invitation.service.js";
import {
  Prisma,
  WorkspaceRole,
  CommentTargetType,
  NotificationEventType,
} from "../../generated/prisma/client.js";
import { NotFoundError, ConflictError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// DATA-08 integration — real PostgreSQL via the app's Prisma client; nothing is mocked.
//
// Each test makes one side hold its lock in an open transaction, starts the real service on
// the other side, proves with pg_blocking_pids that it is waiting on that lock, then releases
// and checks the outcome. No sleeps decide the interleaving.
//
// - "Comment first": a held transaction runs createComment's own repository statements in
//   createComment's order (FOR KEY SHARE lock, then insert); the insert happens only after the
//   deletion is proven to be waiting, so the deletion's cleanup must see a comment that
//   committed after the deletion started.
// - "Deletion first": the real deletion is paused mid-transaction (after it locked the
//   documents) by a blocker on a row it deletes later; the real createComment / moveDocument
//   is then shown to wait on the deletion's backend.
// - Workspace deletion: the same patterns, plus folder deletion, membership operations,
//   invitation acceptance and document creation racing the workspace lock order, including
//   the formerly reproducible window after the comment cleanup (closed by createDocument's
//   workspace FOR SHARE lock).
//
// Tests in this file run sequentially; each seeds its own uniquely named workspace and users.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-data08-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

// ─── Fixtures ────────────────────────────────────────────────────────────────

const commentService = new CommentService();
const documentService = new DocumentService();
const folderService = new FolderService();
const workspaceService = new WorkspaceService();
const membershipService = new MembershipService();
const invitationService = new WorkspaceInvitationService();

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
 * Workspace with OWNER `owner` and EDITOR `editor`; folders root → child; `folderDoc` in
 * child and `rootDoc` at workspace root. Each document has a content row and one existing
 * comment by the editor.
 */
async function seedWorkspace() {
  const [owner, editor] = await Promise.all([createUser("owner"), createUser("editor")]);
  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId: workspace.id, userId: owner.id, role: WorkspaceRole.OWNER },
      { workspaceId: workspace.id, userId: editor.id, role: WorkspaceRole.EDITOR },
    ],
  });

  const root = await prisma.folder.create({
    data: { workspaceId: workspace.id, name: "root", parentFolderId: null, createdById: owner.id },
  });
  const child = await prisma.folder.create({
    data: { workspaceId: workspace.id, name: "child", parentFolderId: root.id, createdById: owner.id },
  });

  const [folderDoc, rootDoc] = await Promise.all([
    prisma.document.create({
      data: { workspaceId: workspace.id, folderId: child.id, name: uniqueName("folder-doc"), createdById: owner.id },
    }),
    prisma.document.create({
      data: { workspaceId: workspace.id, folderId: null, name: uniqueName("root-doc"), createdById: owner.id },
    }),
  ]);

  const [folderDocComment, rootDocComment] = await Promise.all(
    [folderDoc, rootDoc].map(async (document) => {
      await prisma.documentContent.create({
        data: { documentId: document.id, content: { text: "body" } },
      });
      return prisma.comment.create({
        data: {
          content: "existing comment",
          authorId: editor.id,
          targetType: CommentTargetType.DOCUMENT,
          targetId: document.id,
        },
      });
    }),
  );

  return { owner, editor, workspace, root, child, folderDoc, rootDoc, folderDocComment, rootDocComment };
}

function commentCount(documentId: string) {
  return prisma.comment.count({
    where: { targetType: CommentTargetType.DOCUMENT, targetId: documentId },
  });
}

// ─── Lock helpers (same approach as the AUTHZ-02 / DATA-04 integration tests) ─

/** Opens pool connections up front so concurrent transactions never wait on a new connection. */
async function warmConnectionPool(connections = 6): Promise<void> {
  await Promise.all(Array.from({ length: connections }, () => prisma.$queryRaw`SELECT 1`));
}

/** Tracks whether a promise has settled, without consuming its result (also marks it handled). */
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
 * Polls PostgreSQL until some backend is waiting on a lock held by `blockerPid`
 * (pg_blocking_pids) and returns that backend's PID. Fails fast if any tracked operation
 * settles first, since that would mean it never waited.
 */
async function waitForBackendBlockedBy(
  blockerPid: number,
  operations: { settled: boolean }[],
  timeoutMs = 20_000,
): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (operations.some((op) => op.settled)) {
      throw new Error("An operation settled without ever blocking on the held lock");
    }
    const rows = await prisma.$queryRaw<{ pid: number }[]>`
      SELECT pid
      FROM pg_stat_activity
      WHERE ${blockerPid}::int = ANY(pg_blocking_pids(pid))
    `;
    if (rows.length > 0) return rows[0]!.pid;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for an operation to block on the held lock");
}

type TxWork = (tx: Prisma.TransactionClient) => Promise<unknown>;

/**
 * Opens a transaction that runs `work` (taking whatever locks it takes), then holds it open.
 * `locked` resolves with the backend PID once `work` is done (and rejects if the transaction
 * fails first). `release(next?)` lets it continue: `next`, if given, runs in the same
 * transaction before it commits. Calling `release` again is a no-op.
 */
function holdTransaction(work: TxWork) {
  let release!: (next?: TxWork) => void;
  const gate = new Promise<TxWork | undefined>((resolve) => {
    release = (next?: TxWork) => resolve(next);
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
      const next = await gate;
      if (next) await next(tx);
    },
    { timeout: 30_000, maxWait: 15_000 },
  );
  done.catch(failLocked);

  return { locked, release, done };
}

/** Holds createComment's document lock (its first statement) in an open transaction. */
function holdCommentLock(documentId: string, authorId: string, workspaceId: string) {
  return holdTransaction(async (tx) => {
    const locked = await documentRepository.lockByIdForMemberForKeyShare(documentId, authorId, tx);
    expect(locked).toEqual({ id: documentId, workspaceId });
  });
}

/** Then performs createComment's insert in that same transaction. */
function insertComment(documentId: string, authorId: string, created: { id?: string }): TxWork {
  return async (tx) => {
    const comment = await commentRepository.create(
      {
        content: "committed while the deletion was waiting",
        authorId,
        targetType: CommentTargetType.DOCUMENT,
        targetId: documentId,
      },
      tx,
    );
    created.id = comment.id;
  };
}

/** A blocker that holds FOR UPDATE on one row so a later step of a real deletion waits on it. */
function holdRowLock(lock: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  return holdTransaction(lock);
}

/**
 * Failure guard (not an interleaving decision): resolves with the operation's outcome, or
 * fails the test if the operation is still pending after `timeoutMs`, i.e. it was blocked by
 * the held deletion although it should not have been.
 */
async function settlesWhileDeletionIsHeld<T>(
  promise: Promise<T>,
  label: string,
  timeoutMs = 15_000,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const guard = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} did not complete while the workspace deletion held its locks`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([promise, guard]);
  } finally {
    clearTimeout(timer);
  }
}

async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => null,
    (error: unknown) => error,
  );
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, folders, documents (content, versions, access), chats.
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  // Users cascade the comments they authored (including any orphan a failed run left behind).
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

// ─── Document deletion ───────────────────────────────────────────────────────

describe("DATA-08 — comment creation vs document deletion (real PostgreSQL)", { timeout: 90_000 }, () => {
  it("comment first: the deletion waits, the comment commits, then the deletion removes the document and the comment", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();
    const created: { id?: string } = {};

    const commentTx = holdCommentLock(s.rootDoc.id, s.editor.id, s.workspace.id);
    const commentPid = await commentTx.locked;
    let deletion: Promise<unknown> | undefined;
    try {
      deletion = documentService.deleteDocument(s.workspace.id, s.owner.id, s.rootDoc.id);
      const deletionState = trackSettlement(deletion);
      await waitForBackendBlockedBy(commentPid, [deletionState]);

      // Insert only now, while the deletion is provably waiting on the document lock
      commentTx.release(insertComment(s.rootDoc.id, s.editor.id, created));
      await commentTx.done;
    } finally {
      commentTx.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Document deleted successfully" });
    expect(created.id).toBeDefined();
    expect(await prisma.document.findUnique({ where: { id: s.rootDoc.id } })).toBeNull();
    expect(await prisma.comment.findUnique({ where: { id: created.id! } })).toBeNull();
    expect(await commentCount(s.rootDoc.id)).toBe(0);
  });

  it("deletion first: createComment waits, the deletion commits, createComment returns the existing 404 and no comment is created", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();

    // Pauses the real deletion after its DELETE has taken the document row: the cascade to
    // document_contents waits on this blocker.
    const blocker = holdRowLock((tx) =>
      tx.$queryRaw`SELECT id FROM "document_contents" WHERE "documentId" = ${s.rootDoc.id} FOR UPDATE`,
    );
    const blockerPid = await blocker.locked;
    let deletion: Promise<unknown> | undefined;
    let creation: Promise<unknown> | undefined;
    try {
      deletion = documentService.deleteDocument(s.workspace.id, s.owner.id, s.rootDoc.id);
      const deletionState = trackSettlement(deletion);
      const deletionPid = await waitForBackendBlockedBy(blockerPid, [deletionState]);

      creation = commentService.createComment(s.editor.id, {
        content: "too late",
        targetType: "DOCUMENT",
        targetId: s.rootDoc.id,
      });
      const creationState = trackSettlement(creation);
      await waitForBackendBlockedBy(deletionPid, [creationState, deletionState]);
    } finally {
      blocker.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Document deleted successfully" });
    const error = await errorOf(creation!);
    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as Error).message).toBe("Document not found");

    expect(await prisma.document.findUnique({ where: { id: s.rootDoc.id } })).toBeNull();
    expect(await commentCount(s.rootDoc.id)).toBe(0);
  });
});

// ─── Folder deletion ─────────────────────────────────────────────────────────

describe("DATA-08 — comment creation vs folder deletion (real PostgreSQL)", { timeout: 90_000 }, () => {
  it("comment first: the folder deletion waits on the document lock, the comment commits, then the deletion removes it", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();
    const created: { id?: string } = {};

    const commentTx = holdCommentLock(s.folderDoc.id, s.editor.id, s.workspace.id);
    const commentPid = await commentTx.locked;
    let deletion: Promise<unknown> | undefined;
    try {
      deletion = folderService.deleteFolder(s.workspace.id, s.owner.id, s.root.id);
      const deletionState = trackSettlement(deletion);
      // Membership and folder locks are taken; the subtree document lock waits on the comment
      await waitForBackendBlockedBy(commentPid, [deletionState]);

      commentTx.release(insertComment(s.folderDoc.id, s.editor.id, created));
      await commentTx.done;
    } finally {
      commentTx.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Folder deleted successfully" });
    expect(created.id).toBeDefined();
    expect(await prisma.folder.count({ where: { id: { in: [s.root.id, s.child.id] } } })).toBe(0);
    expect(await prisma.document.findUnique({ where: { id: s.folderDoc.id } })).toBeNull();
    expect(await prisma.comment.findUnique({ where: { id: created.id! } })).toBeNull();
    expect(await commentCount(s.folderDoc.id)).toBe(0);
    // A document outside the deleted subtree keeps its comment
    expect(await commentCount(s.rootDoc.id)).toBe(1);
  });

  it("deletion first: createComment waits on the folder deletion's document lock and then returns the existing 404; no orphan", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();

    // Pauses the real folder deletion at its comment cleanup (step 7), i.e. after it locked
    // the subtree's documents (step 5).
    const blocker = holdRowLock((tx) =>
      tx.$queryRaw`SELECT id FROM "comments" WHERE id = ${s.folderDocComment.id} FOR UPDATE`,
    );
    const blockerPid = await blocker.locked;
    let deletion: Promise<unknown> | undefined;
    let creation: Promise<unknown> | undefined;
    try {
      deletion = folderService.deleteFolder(s.workspace.id, s.owner.id, s.root.id);
      const deletionState = trackSettlement(deletion);
      const deletionPid = await waitForBackendBlockedBy(blockerPid, [deletionState]);

      creation = commentService.createComment(s.editor.id, {
        content: "too late",
        targetType: "DOCUMENT",
        targetId: s.folderDoc.id,
      });
      const creationState = trackSettlement(creation);
      await waitForBackendBlockedBy(deletionPid, [creationState, deletionState]);
    } finally {
      blocker.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Folder deleted successfully" });
    const error = await errorOf(creation!);
    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as Error).message).toBe("Document not found");

    expect(await prisma.document.findUnique({ where: { id: s.folderDoc.id } })).toBeNull();
    expect(await commentCount(s.folderDoc.id)).toBe(0);
  });
});

// ─── Document move vs folder deletion ────────────────────────────────────────

describe("DATA-08 — document move vs folder deletion (real PostgreSQL)", { timeout: 90_000 }, () => {
  it("a document cannot be moved out of the subtree while the folder deletion holds its lock", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();

    // Pause the real folder deletion after it locked the subtree documents (as above)
    const blocker = holdRowLock((tx) =>
      tx.$queryRaw`SELECT id FROM "comments" WHERE id = ${s.folderDocComment.id} FOR UPDATE`,
    );
    const blockerPid = await blocker.locked;
    let deletion: Promise<unknown> | undefined;
    let move: Promise<unknown> | undefined;
    try {
      deletion = folderService.deleteFolder(s.workspace.id, s.owner.id, s.root.id);
      const deletionState = trackSettlement(deletion);
      const deletionPid = await waitForBackendBlockedBy(blockerPid, [deletionState]);

      // Move the document to the workspace root, i.e. out of the subtree being deleted
      move = documentService.moveDocument(s.workspace.id, s.editor.id, s.folderDoc.id, {
        folderId: null,
      });
      const moveState = trackSettlement(move);
      await waitForBackendBlockedBy(deletionPid, [moveState, deletionState]);
    } finally {
      blocker.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Folder deleted successfully" });
    // The move resumes only after the document is gone, so it matches no row
    const error = await errorOf(move!);
    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as Error).message).toBe("Document not found");

    // The document did not escape: it was deleted together with its comments
    expect(await prisma.document.findUnique({ where: { id: s.folderDoc.id } })).toBeNull();
    expect(await commentCount(s.folderDoc.id)).toBe(0);
  });
});

// ─── Workspace deletion ──────────────────────────────────────────────────────
// Lock order under test: workspace row FOR NO KEY UPDATE → memberships ORDER BY id FOR UPDATE
// → documents ORDER BY id FOR UPDATE → comment cleanup → DELETE workspace.

/**
 * Pauses the real workspace deletion at its comment cleanup, i.e. after it holds the
 * workspace, membership and document locks: the cleanup DELETE waits on this blocker.
 */
function holdWorkspaceCleanupBlocker(commentId: string) {
  return holdRowLock((tx) => tx.$queryRaw`SELECT id FROM "comments" WHERE id = ${commentId} FOR UPDATE`);
}

async function workspaceGone(workspaceId: string): Promise<boolean> {
  return (await prisma.workspace.findUnique({ where: { id: workspaceId } })) === null;
}

describe("DATA-08 — comment creation vs workspace deletion (real PostgreSQL)", { timeout: 90_000 }, () => {
  it("comment first: the workspace deletion waits on the document lock, the comment commits, then the deletion removes it; other workspaces are untouched", async () => {
    const s = await seedWorkspace();
    const outside = await seedWorkspace();
    await warmConnectionPool();
    const created: { id?: string } = {};

    const commentTx = holdCommentLock(s.rootDoc.id, s.editor.id, s.workspace.id);
    const commentPid = await commentTx.locked;
    let deletion: Promise<unknown> | undefined;
    try {
      deletion = workspaceService.deleteWorkspace(s.workspace.id, s.owner.id);
      const deletionState = trackSettlement(deletion);
      // The workspace and membership locks are taken; the document lock waits on the comment
      await waitForBackendBlockedBy(commentPid, [deletionState]);

      commentTx.release(insertComment(s.rootDoc.id, s.editor.id, created));
      await commentTx.done;
    } finally {
      commentTx.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Workspace deleted successfully" });
    expect(created.id).toBeDefined();
    expect(await workspaceGone(s.workspace.id)).toBe(true);
    expect(await prisma.comment.findUnique({ where: { id: created.id! } })).toBeNull();
    expect(await commentCount(s.rootDoc.id)).toBe(0);
    expect(await commentCount(s.folderDoc.id)).toBe(0);

    // Comments on resources outside the deleted workspace survive
    expect(await commentCount(outside.rootDoc.id)).toBe(1);
    expect(await commentCount(outside.folderDoc.id)).toBe(1);
  });

  it("deletion first: createComment waits on the workspace deletion's document lock, then returns the existing 404; no orphan, other workspaces untouched", async () => {
    const s = await seedWorkspace();
    const outside = await seedWorkspace();
    await warmConnectionPool();

    const blocker = holdWorkspaceCleanupBlocker(s.rootDocComment.id);
    const blockerPid = await blocker.locked;
    let deletion: Promise<unknown> | undefined;
    let creation: Promise<unknown> | undefined;
    try {
      deletion = workspaceService.deleteWorkspace(s.workspace.id, s.owner.id);
      const deletionState = trackSettlement(deletion);
      const deletionPid = await waitForBackendBlockedBy(blockerPid, [deletionState]);

      creation = commentService.createComment(s.editor.id, {
        content: "too late",
        targetType: "DOCUMENT",
        targetId: s.folderDoc.id,
      });
      const creationState = trackSettlement(creation);
      // Proves the document lock is held before the comment cleanup runs
      await waitForBackendBlockedBy(deletionPid, [creationState, deletionState]);
    } finally {
      blocker.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Workspace deleted successfully" });
    const error = await errorOf(creation!);
    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as Error).message).toBe("Document not found");

    expect(await workspaceGone(s.workspace.id)).toBe(true);
    expect(await commentCount(s.folderDoc.id)).toBe(0);
    expect(await commentCount(s.rootDoc.id)).toBe(0);
    expect(await commentCount(outside.rootDoc.id)).toBe(1);
    expect(await commentCount(outside.folderDoc.id)).toBe(1);
  });
});

describe("DATA-08 — folder deletion vs workspace deletion (real PostgreSQL)", { timeout: 90_000 }, () => {
  it("folder deletion first: the workspace deletion waits at the membership lock, both complete, no deadlock", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();

    // Folder deletion (by the EDITOR) paused at its comment cleanup: it holds the editor's
    // membership row, the subtree folders and the subtree document.
    const blocker = holdRowLock((tx) =>
      tx.$queryRaw`SELECT id FROM "comments" WHERE id = ${s.folderDocComment.id} FOR UPDATE`,
    );
    const blockerPid = await blocker.locked;
    let folderDeletion: Promise<unknown> | undefined;
    let workspaceDeletion: Promise<unknown> | undefined;
    try {
      folderDeletion = folderService.deleteFolder(s.workspace.id, s.editor.id, s.root.id);
      const folderState = trackSettlement(folderDeletion);
      const folderPid = await waitForBackendBlockedBy(blockerPid, [folderState]);

      workspaceDeletion = workspaceService.deleteWorkspace(s.workspace.id, s.owner.id);
      const workspaceState = trackSettlement(workspaceDeletion);
      // Workspace deletion waits on the folder deletion (at the editor's membership row), while
      // holding nothing the folder deletion still needs.
      await waitForBackendBlockedBy(folderPid, [workspaceState, folderState]);
    } finally {
      blocker.release();
    }

    // Neither side is aborted (a deadlock would reject one of them with 40P01)
    await expect(folderDeletion).resolves.toEqual({ message: "Folder deleted successfully" });
    await expect(workspaceDeletion).resolves.toEqual({ message: "Workspace deleted successfully" });
    expect(await workspaceGone(s.workspace.id)).toBe(true);
    expect(await commentCount(s.folderDoc.id)).toBe(0);
    expect(await commentCount(s.rootDoc.id)).toBe(0);
  });

  it("workspace deletion first: the folder deletion waits at its membership lock holding nothing, then gets 404; no deadlock", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();

    const blocker = holdWorkspaceCleanupBlocker(s.rootDocComment.id);
    const blockerPid = await blocker.locked;
    let workspaceDeletion: Promise<unknown> | undefined;
    let folderDeletion: Promise<unknown> | undefined;
    try {
      workspaceDeletion = workspaceService.deleteWorkspace(s.workspace.id, s.owner.id);
      const workspaceState = trackSettlement(workspaceDeletion);
      const workspacePid = await waitForBackendBlockedBy(blockerPid, [workspaceState]);

      folderDeletion = folderService.deleteFolder(s.workspace.id, s.editor.id, s.root.id);
      const folderState = trackSettlement(folderDeletion);
      await waitForBackendBlockedBy(workspacePid, [folderState, workspaceState]);
    } finally {
      blocker.release();
    }

    await expect(workspaceDeletion).resolves.toEqual({ message: "Workspace deleted successfully" });
    // The folder deletion's membership lock finds the row gone: its existing 404
    const error = await errorOf(folderDeletion!);
    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as Error).message).toBe("Workspace not found");
    expect(await workspaceGone(s.workspace.id)).toBe(true);
  });
});

describe("DATA-08 — membership operations vs workspace deletion (real PostgreSQL)", { timeout: 90_000 }, () => {
  it("a role change holding the membership row can still insert its workspace notification while the deletion holds the workspace lock (the FOR UPDATE cycle is gone)", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();
    const editorMembership = await prisma.workspaceMembership.findUniqueOrThrow({
      where: { workspaceId_userId: { workspaceId: s.workspace.id, userId: s.editor.id } },
    });

    // changeMemberRole's write sequence, step 1: update the target's membership row (same
    // repository method), and hold it.
    const roleChange = holdTransaction((tx) =>
      membershipRepository.updateMembershipRole(
        editorMembership.id,
        WorkspaceRole.VIEWER,
        WorkspaceRole.EDITOR,
        tx,
      ),
    );
    const roleChangePid = await roleChange.locked;
    let deletion: Promise<unknown> | undefined;
    try {
      deletion = workspaceService.deleteWorkspace(s.workspace.id, s.owner.id);
      const deletionState = trackSettlement(deletion);
      // The deletion already holds the workspace row lock and now waits on the membership
      await waitForBackendBlockedBy(roleChangePid, [deletionState]);

      // Step 2: the WORKSPACE_ROLE_CHANGED notification insert, whose FK check takes
      // FOR KEY SHARE on the workspace row. With FOR UPDATE on the workspace this would wait
      // on the deletion, which waits on us: a deadlock. With FOR NO KEY UPDATE it proceeds.
      roleChange.release(async (tx) => {
        await tx.notification.create({
          data: {
            eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED,
            recipientId: s.editor.id,
            actorId: s.owner.id,
            workspaceId: s.workspace.id,
            data: { workspaceName: s.workspace.name, role: "VIEWER", previousRole: "EDITOR" },
          },
        });
      });
      await roleChange.done;
    } finally {
      roleChange.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Workspace deleted successfully" });
    expect(await workspaceGone(s.workspace.id)).toBe(true);
    // Notification retention unchanged: kept, with workspaceId set to NULL by the cascade
    const notifications = await prisma.notification.findMany({
      where: { recipientId: s.editor.id, eventType: NotificationEventType.WORKSPACE_ROLE_CHANGED },
    });
    expect(notifications).toHaveLength(1);
    expect(notifications[0]!.workspaceId).toBeNull();
  });

  it("a role change started after the deletion locked the memberships waits holding nothing, then fails cleanly", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();

    const blocker = holdWorkspaceCleanupBlocker(s.rootDocComment.id);
    const blockerPid = await blocker.locked;
    let deletion: Promise<unknown> | undefined;
    let roleChange: Promise<unknown> | undefined;
    try {
      deletion = workspaceService.deleteWorkspace(s.workspace.id, s.owner.id);
      const deletionState = trackSettlement(deletion);
      const deletionPid = await waitForBackendBlockedBy(blockerPid, [deletionState]);

      roleChange = membershipService.changeMemberRole(s.owner.id, s.workspace.id, s.editor.id, {
        role: WorkspaceRole.VIEWER,
      });
      const roleChangeState = trackSettlement(roleChange);
      // Its membership UPDATE waits on the deletion's membership lock
      await waitForBackendBlockedBy(deletionPid, [roleChangeState, deletionState]);
    } finally {
      blocker.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Workspace deleted successfully" });
    // The membership row is gone when the UPDATE resumes: the existing optimistic-guard error
    const error = await errorOf(roleChange!);
    expect(error).toBeInstanceOf(ConflictError);
    expect(await workspaceGone(s.workspace.id)).toBe(true);
  });

  it("invitation acceptance (invitation row, then membership insert) completes while the deletion holds its locks, and the cascade removes the new membership", async () => {
    const s = await seedWorkspace();
    const invitee = await createUser("invitee");
    const invitation = await prisma.workspaceInvitation.create({
      data: {
        workspaceId: s.workspace.id,
        inviterId: s.owner.id,
        inviteeId: invitee.id,
        inviteeEmail: invitee.email,
        role: WorkspaceRole.EDITOR,
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      },
    });
    await warmConnectionPool();

    const blocker = holdWorkspaceCleanupBlocker(s.rootDocComment.id);
    const blockerPid = await blocker.locked;
    let deletion: Promise<unknown> | undefined;
    try {
      deletion = workspaceService.deleteWorkspace(s.workspace.id, s.owner.id);
      const deletionState = trackSettlement(deletion);
      await waitForBackendBlockedBy(blockerPid, [deletionState]);

      // The membership insert takes FOR KEY SHARE on the workspace row, which does not conflict
      // with the deletion's FOR NO KEY UPDATE, so acceptance is not blocked (with FOR UPDATE it
      // would wait while holding the invitation row the cascade needs).
      const accepted = await settlesWhileDeletionIsHeld(
        invitationService.respondToInvitation(invitee.id, invitation.id, { status: "ACCEPTED" }),
        "Invitation acceptance",
      );
      expect(accepted).toMatchObject({ id: invitation.id, status: "ACCEPTED" });
    } finally {
      blocker.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Workspace deleted successfully" });
    expect(await workspaceGone(s.workspace.id)).toBe(true);
    expect(
      await prisma.workspaceMembership.count({ where: { workspaceId: s.workspace.id } }),
    ).toBe(0);
    expect(await prisma.workspaceInvitation.findUnique({ where: { id: invitation.id } })).toBeNull();
  });
});

// createDocument locks the workspace row FOR SHARE as the first statement of its transaction.
// FOR SHARE conflicts with the deletion's FOR NO KEY UPDATE, so a document can no longer be
// inserted once the deletion holds its workspace lock (and so after its comment cleanup).

describe("DATA-08 — document creation vs workspace deletion (real PostgreSQL)", { timeout: 90_000 }, () => {
  it("creation first: the deletion waits on the creation's workspace lock, then locks and removes the new document and its comment", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();
    const created: { documentId?: string; commentId?: string } = {};

    // createDocument's statements in its order (real repository methods): the workspace
    // FOR SHARE lock, then the insert. Held open after the lock.
    const creation = holdTransaction(async (tx) => {
      expect(await workspaceRepository.lockWorkspaceForShare(s.workspace.id, tx)).toBe(true);
    });
    const creationPid = await creation.locked;
    let deletion: Promise<unknown> | undefined;
    try {
      deletion = workspaceService.deleteWorkspace(s.workspace.id, s.owner.id);
      const deletionState = trackSettlement(deletion);
      // The deletion's first lock (workspace FOR NO KEY UPDATE) waits on the creation
      await waitForBackendBlockedBy(creationPid, [deletionState]);

      // Insert the document, plus a comment on it, then commit
      creation.release(async (tx) => {
        const document = await documentRepository.create(
          {
            workspaceId: s.workspace.id,
            name: uniqueName("early-doc"),
            folderId: null,
            createdById: s.editor.id,
          },
          tx,
        );
        created.documentId = document.id;
        const comment = await commentRepository.create(
          {
            content: "on a document created before the deletion's locks",
            authorId: s.editor.id,
            targetType: CommentTargetType.DOCUMENT,
            targetId: document.id,
          },
          tx,
        );
        created.commentId = comment.id;
      });
      await creation.done;
    } finally {
      creation.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Workspace deleted successfully" });
    expect(await workspaceGone(s.workspace.id)).toBe(true);
    // The deletion's later document-lock and cleanup statements saw the committed document
    expect(await prisma.document.findUnique({ where: { id: created.documentId! } })).toBeNull();
    expect(await prisma.comment.findUnique({ where: { id: created.commentId! } })).toBeNull();
  });

  it("deletion first: the real createDocument waits on the deletion's workspace lock, then returns 404 and creates nothing", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();
    const lateName = uniqueName("late-doc");

    const blocker = holdWorkspaceCleanupBlocker(s.rootDocComment.id);
    const blockerPid = await blocker.locked;
    let deletion: Promise<unknown> | undefined;
    let creation: Promise<unknown> | undefined;
    try {
      deletion = workspaceService.deleteWorkspace(s.workspace.id, s.owner.id);
      const deletionState = trackSettlement(deletion);
      const deletionPid = await waitForBackendBlockedBy(blockerPid, [deletionState]);

      creation = documentService.createDocument(s.workspace.id, s.editor.id, {
        name: lateName,
        folderId: null,
      });
      const creationState = trackSettlement(creation);
      // Its FOR SHARE lock waits on the deletion's FOR NO KEY UPDATE
      await waitForBackendBlockedBy(deletionPid, [creationState, deletionState]);
    } finally {
      blocker.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Workspace deleted successfully" });
    const error = await errorOf(creation!);
    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as Error).message).toBe("Workspace not found");

    expect(await workspaceGone(s.workspace.id)).toBe(true);
    expect(await prisma.document.count({ where: { name: lateName } })).toBe(0);
  });

  it("former residual window (now closed): with the final DELETE waiting after the comment cleanup, createDocument waits and returns 404; no document and no orphan comment", async () => {
    const s = await seedWorkspace();
    await warmConnectionPool();
    const lateName = uniqueName("late-doc");

    // A concurrent transaction holding FOR KEY SHARE on the workspace row (as any insert that
    // references the workspace does, e.g. a notification or an invitation) makes the
    // deletion's final DELETE wait AFTER its comment cleanup has already run.
    const keyShareHolder = holdTransaction((tx) =>
      tx.$queryRaw`SELECT id FROM "workspaces" WHERE id = ${s.workspace.id} FOR KEY SHARE`,
    );
    const holderPid = await keyShareHolder.locked;
    let deletion: Promise<unknown> | undefined;
    let creation: Promise<unknown> | undefined;
    try {
      deletion = workspaceService.deleteWorkspace(s.workspace.id, s.owner.id);
      const deletionState = trackSettlement(deletion);
      // The deletion has locked everything, cleaned up comments, and is waiting at DELETE
      const deletionPid = await waitForBackendBlockedBy(holderPid, [deletionState]);

      // Inside that window, the real createDocument can no longer insert: its FOR SHARE lock
      // conflicts with the FOR NO KEY UPDATE the deletion has held since its first statement.
      creation = documentService.createDocument(s.workspace.id, s.editor.id, {
        name: lateName,
        folderId: null,
      });
      const creationState = trackSettlement(creation);
      await waitForBackendBlockedBy(deletionPid, [creationState, deletionState]);
    } finally {
      keyShareHolder.release();
    }

    await expect(deletion).resolves.toEqual({ message: "Workspace deleted successfully" });
    const error = await errorOf(creation!);
    expect(error).toBeInstanceOf(NotFoundError);
    expect((error as Error).message).toBe("Workspace not found");

    expect(await workspaceGone(s.workspace.id)).toBe(true);
    // No late document, so nothing can be commented on: the editor has no surviving comments
    // (their two seeded comments were removed by the cleanup).
    expect(await prisma.document.count({ where: { name: lateName } })).toBe(0);
    expect(await prisma.comment.count({ where: { authorId: s.editor.id } })).toBe(0);
  });
});

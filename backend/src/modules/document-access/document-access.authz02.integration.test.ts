import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentAccessService } from "./document-access.service.js";
import { MembershipService } from "../memberships/membership.service.js";
import { Prisma, WorkspaceRole, DocumentRole } from "../../generated/prisma/client.js";
import { ForbiddenError, NotFoundError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// AUTHZ-02 integration — Real PostgreSQL via the app's Prisma client.
// Real DocumentAccessService (resolver, sharing policy, row lock); nothing is mocked.
// Tests in this file run sequentially (Vitest default within a file); each test
// seeds its own uniquely named workspace and users.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-doc-authz02-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";
const INCREASE_ONLY_MESSAGE =
  "Document editors can only grant access that increases a member's permission";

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

/** A workspace with an OWNER, an actor at `actorRole`, a target at `targetRole`, and one document. */
async function seed(actorRole: WorkspaceRole, targetRole: WorkspaceRole) {
  const owner = await createUser("owner");
  const actor = await createUser("actor");
  const target = await createUser("target");
  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId: workspace.id, userId: owner.id, role: WorkspaceRole.OWNER },
      { workspaceId: workspace.id, userId: actor.id, role: actorRole },
      { workspaceId: workspace.id, userId: target.id, role: targetRole },
    ],
  });
  const document = await prisma.document.create({
    data: { workspaceId: workspace.id, name: "Shared plan", createdById: owner.id },
  });
  return { owner, actor, target, workspace, document };
}

function findOverride(documentId: string, userId: string) {
  return prisma.documentAccess.findUnique({
    where: { documentId_userId: { documentId, userId } },
  });
}

function countShareNotifications(documentId: string, recipientId: string) {
  return prisma.notification.count({ where: { documentId, recipientId } });
}

/**
 * Opens several pool connections up front. The service's own $transaction uses Prisma's
 * default maxWait (2s) to start; on a high-latency link, opening a brand-new connection can
 * exceed that and fail with P2028 before the code under test even runs.
 */
async function warmConnectionPool(connections = 4): Promise<void> {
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
 * Polls PostgreSQL until some backend is waiting on a lock held by `blockerPid`
 * (pg_blocking_pids), i.e. the share is provably blocked on the membership row lock.
 * Fails fast if the share settles first (it never blocked), or after `timeoutMs`.
 */
async function waitUntilBlockedBy(
  blockerPid: number,
  share: { settled: boolean },
  timeoutMs = 15_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (share.settled) {
      throw new Error("The share settled without ever blocking on the membership row lock");
    }
    const rows = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting
      FROM pg_stat_activity
      WHERE ${blockerPid}::int = ANY(pg_blocking_pids(pid))
    `;
    if ((rows[0]?.waiting ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for the share to block on the membership row lock");
}

/**
 * Opens a transaction that locks the target's membership row (as changeMemberRole /
 * removeMember / leaveWorkspace do), applies `mutate`, then holds the lock until
 * `release()` is called. `locked` resolves with the blocker's backend PID once the lock
 * and mutation are in place, and rejects if the blocker fails first.
 */
function holdMembershipLock(
  workspaceId: string,
  userId: string,
  mutate: (tx: Prisma.TransactionClient) => Promise<unknown>,
) {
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
      await tx.$queryRaw`
        SELECT id FROM "workspace_memberships"
        WHERE "workspaceId" = ${workspaceId} AND "userId" = ${userId}
        FOR UPDATE
      `;
      await mutate(tx);
      markLocked(pid);
      await gate;
    },
    { timeout: 30_000, maxWait: 15_000 },
  );
  done.catch(failLocked);

  return { locked, release, done };
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, documents and document_access rows.
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  // Users cascade the notifications they received.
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

describe("Document sharing policy — real PostgreSQL (AUTHZ-02)", { timeout: 30_000 }, () => {
  it.each([DocumentRole.VIEWER, DocumentRole.COMMENTER])(
    "a workspace EDITOR cannot downgrade another workspace EDITOR to %s; no override, still EDITOR",
    async (requested) => {
      const { actor, target, workspace, document } = await seed(WorkspaceRole.EDITOR, WorkspaceRole.EDITOR);

      const attempt = service.setDocumentAccess(workspace.id, actor.id, document.id, target.id, {
        role: requested,
      });
      await expect(attempt).rejects.toBeInstanceOf(ForbiddenError);
      await expect(attempt).rejects.toThrow(INCREASE_ONLY_MESSAGE);

      expect(await findOverride(document.id, target.id)).toBeNull();
      expect(await countShareNotifications(document.id, target.id)).toBe(0);

      const resolved = await service.resolveDocumentAccess(workspace.id, document.id, target.id);
      expect(resolved.effectiveAccess).toBe("EDITOR");
      expect(resolved.canEdit).toBe(true);
      expect(resolved.isOverridden).toBe(false);
    },
  );

  it("a workspace EDITOR can grant COMMENTER to a workspace VIEWER; it persists and resolves", async () => {
    const { actor, target, workspace, document } = await seed(WorkspaceRole.EDITOR, WorkspaceRole.VIEWER);

    const dto = await service.setDocumentAccess(workspace.id, actor.id, document.id, target.id, {
      role: DocumentRole.COMMENTER,
    });
    expect(dto.role).toBe("COMMENTER");
    expect(dto.sharedById).toBe(actor.id);

    const row = await findOverride(document.id, target.id);
    expect(row).not.toBeNull();
    expect(row!.role).toBe(DocumentRole.COMMENTER);
    expect(row!.sharedById).toBe(actor.id);
    expect(await countShareNotifications(document.id, target.id)).toBe(1);

    const resolved = await service.resolveDocumentAccess(workspace.id, document.id, target.id);
    expect(resolved.effectiveAccess).toBe("COMMENTER");
    expect(resolved.canComment).toBe(true);
    expect(resolved.canEdit).toBe(false);
  });

  it("a workspace EDITOR cannot grant VIEWER to a workspace VIEWER (equal rank)", async () => {
    const { actor, target, workspace, document } = await seed(WorkspaceRole.EDITOR, WorkspaceRole.VIEWER);

    await expect(
      service.setDocumentAccess(workspace.id, actor.id, document.id, target.id, { role: DocumentRole.VIEWER }),
    ).rejects.toThrow(INCREASE_ONLY_MESSAGE);
    expect(await findOverride(document.id, target.id)).toBeNull();
  });

  it.each([WorkspaceRole.OWNER, WorkspaceRole.ADMIN])(
    "a workspace %s can still downgrade a workspace EDITOR to VIEWER; it persists and resolves",
    async (actorRole) => {
      const { actor, target, workspace, document } = await seed(actorRole, WorkspaceRole.EDITOR);

      await service.setDocumentAccess(workspace.id, actor.id, document.id, target.id, {
        role: DocumentRole.VIEWER,
      });

      const row = await findOverride(document.id, target.id);
      expect(row!.role).toBe(DocumentRole.VIEWER);

      const resolved = await service.resolveDocumentAccess(workspace.id, document.id, target.id);
      expect(resolved.effectiveAccess).toBe("VIEWER");
      expect(resolved.canEdit).toBe(false);
    },
  );

  it("a share waits for a concurrent role promotion holding the membership lock, then sees the new role", async () => {
    const { actor, target, workspace, document } = await seed(WorkspaceRole.EDITOR, WorkspaceRole.VIEWER);
    await warmConnectionPool();

    // Simulates changeMemberRole: lock the target row and promote VIEWER → EDITOR, uncommitted.
    const blocker = holdMembershipLock(workspace.id, target.id, (tx) =>
      tx.workspaceMembership.update({
        where: { workspaceId_userId: { workspaceId: workspace.id, userId: target.id } },
        data: { role: WorkspaceRole.EDITOR },
      }),
    );
    const blockerPid = await blocker.locked;

    // Against the committed VIEWER role, COMMENTER would be an increase and succeed.
    const share = service.setDocumentAccess(workspace.id, actor.id, document.id, target.id, {
      role: DocumentRole.COMMENTER,
    });
    share.catch(() => undefined); // observed below; avoid an unhandled rejection while blocked
    const shareState = trackSettlement(share);

    try {
      // Proven by PostgreSQL, not by timing: the share's backend is waiting on the blocker's lock.
      await waitUntilBlockedBy(blockerPid, shareState);
      expect(shareState.settled).toBe(false);
    } finally {
      blocker.release();
    }
    await blocker.done;

    // After the promotion commits, the share re-reads the target as EDITOR: COMMENTER is a downgrade.
    await expect(share).rejects.toThrow(INCREASE_ONLY_MESSAGE);
    expect(await findOverride(document.id, target.id)).toBeNull();
    expect(await countShareNotifications(document.id, target.id)).toBe(0);

    const resolved = await service.resolveDocumentAccess(workspace.id, document.id, target.id);
    expect(resolved.effectiveAccess).toBe("EDITOR");
  });

  it("a share waits for a concurrent member removal holding the membership lock, then 404s with no orphan override", async () => {
    const { actor, target, workspace, document } = await seed(WorkspaceRole.EDITOR, WorkspaceRole.VIEWER);
    await warmConnectionPool();

    // Simulates removeMember: lock the target row and delete the membership, uncommitted.
    const blocker = holdMembershipLock(workspace.id, target.id, (tx) =>
      tx.workspaceMembership.delete({
        where: { workspaceId_userId: { workspaceId: workspace.id, userId: target.id } },
      }),
    );
    const blockerPid = await blocker.locked;

    const share = service.setDocumentAccess(workspace.id, actor.id, document.id, target.id, {
      role: DocumentRole.COMMENTER,
    });
    share.catch(() => undefined);
    const shareState = trackSettlement(share);

    try {
      await waitUntilBlockedBy(blockerPid, shareState);
      expect(shareState.settled).toBe(false);
    } finally {
      blocker.release();
    }
    await blocker.done;

    await expect(share).rejects.toBeInstanceOf(NotFoundError);
    await expect(share).rejects.toThrow("Member not found in this workspace");
    expect(await findOverride(document.id, target.id)).toBeNull();
    expect(await countShareNotifications(document.id, target.id)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// DATA-05 — no stale override survives concurrent sharing and membership removal.
// Both flows lock the target's membership row first (AUTHZ-02 protocol), then touch
// document_access. These tests pin the two interleavings not covered above.
// ---------------------------------------------------------------------------
const membershipService = new MembershipService();

function findMembership(workspaceId: string, userId: string) {
  return prisma.workspaceMembership.findUnique({
    where: { workspaceId_userId: { workspaceId, userId } },
  });
}

describe("Sharing vs membership removal — no stale overrides (DATA-05)", { timeout: 60_000 }, () => {
  it("when a share holds the membership lock first, removeMember waits and then deletes the override it committed", async () => {
    const { owner, actor, target, workspace, document } = await seed(WorkspaceRole.EDITOR, WorkspaceRole.VIEWER);
    await warmConnectionPool();

    // Simulates setDocumentAccess winning the race: lock the target membership row, then insert
    // the override, uncommitted.
    const blocker = holdMembershipLock(workspace.id, target.id, (tx) =>
      tx.documentAccess.create({
        data: { documentId: document.id, userId: target.id, role: DocumentRole.COMMENTER, sharedById: actor.id },
      }),
    );

    let removal: Promise<{ message: string }> | undefined;
    try {
      const blockerPid = await blocker.locked;

      // The real removal (OWNER removes a VIEWER) must wait on the target's membership row lock.
      removal = membershipService.removeMember(owner.id, workspace.id, target.id);
      removal.catch(() => undefined); // observed below
      const removalState = trackSettlement(removal);

      await waitUntilBlockedBy(blockerPid, removalState);
      expect(removalState.settled).toBe(false);
    } finally {
      blocker.release(); // the share commits its override
    }
    await blocker.done;

    // Removal resumes after the commit; its override cleanup is a new statement that sees the
    // committed override and deletes it together with the membership.
    await expect(removal!).resolves.toEqual({ message: "Member removed successfully" });
    expect(await findMembership(workspace.id, target.id)).toBeNull();
    expect(await findOverride(document.id, target.id)).toBeNull();
    expect(
      await prisma.documentAccess.count({ where: { userId: target.id, document: { workspaceId: workspace.id } } }),
    ).toBe(0);
  });

  it("when a removal holds the membership lock first, an update of the existing override waits and then 404s", async () => {
    const { owner, target, workspace, document } = await seed(WorkspaceRole.EDITOR, WorkspaceRole.VIEWER);
    await prisma.documentAccess.create({
      data: { documentId: document.id, userId: target.id, role: DocumentRole.VIEWER, sharedById: owner.id },
    });
    await warmConnectionPool();

    // Simulates removeMember winning the race, in its real order: lock the membership row,
    // delete the member's overrides in this workspace, delete the membership; uncommitted.
    const blocker = holdMembershipLock(workspace.id, target.id, async (tx) => {
      await tx.documentAccess.deleteMany({
        where: { userId: target.id, document: { workspaceId: workspace.id } },
      });
      await tx.workspaceMembership.delete({
        where: { workspaceId_userId: { workspaceId: workspace.id, userId: target.id } },
      });
    });

    let update: Promise<unknown> | undefined;
    try {
      const blockerPid = await blocker.locked;

      // The real update of the existing override (OWNER: VIEWER → EDITOR) must wait on the
      // target's membership row lock.
      update = service.setDocumentAccess(workspace.id, owner.id, document.id, target.id, {
        role: DocumentRole.EDITOR,
      });
      update.catch(() => undefined); // observed below
      const updateState = trackSettlement(update);

      await waitUntilBlockedBy(blockerPid, updateState);
      expect(updateState.settled).toBe(false);
    } finally {
      blocker.release(); // the removal commits
    }
    await blocker.done;

    // The update's lock finds no membership row after the removal commits.
    await expect(update!).rejects.toBeInstanceOf(NotFoundError);
    await expect(update!).rejects.toThrow("Member not found in this workspace");
    expect(await findMembership(workspace.id, target.id)).toBeNull();
    expect(await findOverride(document.id, target.id)).toBeNull();
    expect(await countShareNotifications(document.id, target.id)).toBe(0);
  });
});

import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { FolderRepository } from "./folder.repository.js";
import { Prisma } from "../../generated/prisma/client.js";
import { BadRequestError, ConflictError } from "../../errors/app.error.js";

// ---------------------------------------------------------------------------
// DATA-02 integration — Real PostgreSQL via the app's Prisma client.
// Exercises the real FolderRepository.moveFolder SQL (workspace move lock, sorted folder
// locks, recursive cycle check, duplicate-name check). Nothing is mocked.
// Tests run sequentially (Vitest default within a file); each test builds its own folders.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-folder-move-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";
const CYCLE_MESSAGE = "Cannot move a folder into one of its descendants (circular dependency)";

// ─── Helpers ─────────────────────────────────────────────────────────────────

const repository = new FolderRepository();

function uniqueName(label: string): string {
  return `${TEST_PREFIX}${label}-${randomUUID()}`;
}

let workspaceId: string;
let userId: string;

/** Creates a folder under `parentFolderId` (or at root). Names are unique per test run. */
async function createFolder(label: string, parentFolderId: string | null = null, name?: string) {
  const folder = await prisma.folder.create({
    data: { workspaceId, name: name ?? uniqueName(label), parentFolderId, createdById: userId },
  });
  return folder.id;
}

async function parentOf(folderId: string): Promise<string | null> {
  const folder = await prisma.folder.findUnique({ where: { id: folderId }, select: { parentFolderId: true } });
  return folder!.parentFolderId;
}

/** Opens pool connections up front so the concurrent transaction never waits on a new connection. */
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
 * Polls PostgreSQL until a backend is blocked by `blockerPid` (pg_blocking_pids) while executing
 * the workspace move-lock statement, proving the wait is on the workspace row lock specifically.
 * Fails fast if the tracked operation settles first (it never blocked), or after `timeoutMs`.
 */
async function waitUntilBlockedOnWorkspaceLock(
  blockerPid: number,
  operation: { settled: boolean },
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (operation.settled) {
      throw new Error("The move settled without ever blocking on the workspace lock");
    }
    const rows = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting
      FROM pg_stat_activity
      WHERE ${blockerPid}::int = ANY(pg_blocking_pids(pid))
        AND query ILIKE '%FROM "workspaces"%FOR NO KEY UPDATE%'
    `;
    if ((rows[0]?.waiting ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for the move to block on the workspace lock");
}

/**
 * Opens a transaction that runs `work`, then holds it open until `release()`.
 * `locked` resolves with the backend PID once `work` is done, and rejects if the
 * transaction fails first.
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
  // Workspaces cascade their folders and memberships.
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Lifecycle ───────────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();

  const user = await prisma.user.create({
    data: {
      email: `${uniqueName("user")}@test.local`,
      name: "folder mover",
      passwordHash: PASSWORD_HASH,
      isEmailVerified: true,
      verifiedAt: new Date(),
    },
  });
  userId = user.id;
  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  workspaceId = workspace.id;
}, 60_000);

afterAll(async () => {
  await deleteTestData();
}, 30_000);

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("Folder move hierarchy rules — real PostgreSQL (DATA-02)", { timeout: 60_000 }, () => {
  it("rejects moving a folder into itself", async () => {
    const a = await createFolder("self");

    const attempt = repository.moveFolder(workspaceId, a, a);
    await expect(attempt).rejects.toBeInstanceOf(BadRequestError);
    await expect(attempt).rejects.toThrow("A folder cannot be moved into itself");
    expect(await parentOf(a)).toBeNull();
  });

  it("rejects moving a folder into its direct child", async () => {
    const a = await createFolder("parent");
    const b = await createFolder("child", a);

    const attempt = repository.moveFolder(workspaceId, a, b);
    await expect(attempt).rejects.toBeInstanceOf(BadRequestError);
    await expect(attempt).rejects.toThrow(CYCLE_MESSAGE);
    expect(await parentOf(a)).toBeNull();
  });

  it("rejects moving a folder into a deeper descendant", async () => {
    const a = await createFolder("top");
    const b = await createFolder("middle", a);
    const c = await createFolder("bottom", b);

    await expect(repository.moveFolder(workspaceId, a, c)).rejects.toThrow(CYCLE_MESSAGE);
    expect(await parentOf(a)).toBeNull();
    expect(await parentOf(c)).toBe(b);
  });

  it("persists a valid nested move", async () => {
    const x = await createFolder("x");
    const y = await createFolder("y");

    const moved = await repository.moveFolder(workspaceId, x, y);

    expect(moved.parentFolderId).toBe(y);
    expect(await parentOf(x)).toBe(y);
  });

  it("persists a move to the workspace root", async () => {
    const a = await createFolder("root-parent");
    const b = await createFolder("root-child", a);

    const moved = await repository.moveFolder(workspaceId, b, null);

    expect(moved.parentFolderId).toBeNull();
    expect(await parentOf(b)).toBeNull();
  });

  it("keeps the 409 for a duplicate folder name in the destination", async () => {
    const sharedName = uniqueName("same-name");
    const destination = await createFolder("destination");
    await createFolder("existing", destination, sharedName);
    const mover = await createFolder("mover", null, sharedName.toUpperCase()); // case-insensitive clash

    const attempt = repository.moveFolder(workspaceId, mover, destination);
    await expect(attempt).rejects.toBeInstanceOf(ConflictError);
    await expect(attempt).rejects.toThrow("A folder with this name already exists in this location");
    expect(await parentOf(mover)).toBeNull();
  });

  it("treats _ in a name as a plain character: a similar name does not block the move", async () => {
    const base = uniqueName("wildcard");
    const destination = await createFolder("wildcard-destination");
    await createFolder("similar", destination, `${base} 1`);
    const mover = await createFolder("mover", null, `${base}_1`);

    expect(await repository.findByNameAndParent(workspaceId, destination, `${base}_1`)).toBeNull();
    await repository.moveFolder(workspaceId, mover, destination);

    expect(await parentOf(mover)).toBe(destination);
    const found = await repository.findByNameAndParent(workspaceId, destination, `${base}_1`.toUpperCase());
    expect(found?.id).toBe(mover);
  });
});

describe("Concurrent folder moves cannot create a cycle — real PostgreSQL (DATA-02)", { timeout: 60_000 }, () => {
  it("a move waits for a concurrent move holding the workspace lock, then detects the cycle it would close", async () => {
    // Independent trees: P → P1 and Q → Q1
    const p = await createFolder("P");
    const p1 = await createFolder("P1", p);
    const q = await createFolder("Q");
    const q1 = await createFolder("Q1", q);
    await warmConnectionPool();

    // Concurrent move "P into Q1", held uncommitted. It takes the workspace move lock first,
    // exactly as moveFolder does, then reparents P.
    const blocker = holdTransaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "workspaces" WHERE id = ${workspaceId} FOR NO KEY UPDATE`;
      await tx.folder.update({ where: { id: p }, data: { parentFolderId: q1 } });
    });

    let move: Promise<unknown> | undefined;
    try {
      const blockerPid = await blocker.locked;

      // The real move "Q into P1". Its source/target rows (Q, P1) are disjoint from the
      // blocker's, so before DATA-02 it would not have waited and would have closed the cycle.
      move = repository.moveFolder(workspaceId, q, p1);
      move.catch(() => undefined); // observed below
      const state = trackSettlement(move);

      // Proven by PostgreSQL: the move is blocked by the held transaction on the workspace lock.
      await waitUntilBlockedOnWorkspaceLock(blockerPid, state);
      expect(state.settled).toBe(false);
    } finally {
      blocker.release(); // commit P → Q1
    }
    await blocker.done;

    // The move resumes, sees P under Q1, and detects that Q → P1 would create a cycle.
    await expect(move!).rejects.toBeInstanceOf(BadRequestError);
    await expect(move!).rejects.toThrow(CYCLE_MESSAGE);

    // Persisted hierarchy: P → Q1 committed, Q still at root, no cycle.
    expect(await parentOf(p)).toBe(q1);
    expect(await parentOf(q1)).toBe(q);
    expect(await parentOf(q)).toBeNull();
    expect(await parentOf(p1)).toBe(p);
  });
});

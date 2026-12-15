import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { randomUUID } from "node:crypto";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { DocumentVersionRepository } from "./document-version.repository.js";
import { Prisma, WorkspaceRole } from "../../generated/prisma/client.js";

// ---------------------------------------------------------------------------
// DATA-01 integration — Real PostgreSQL via the app's Prisma client and @prisma/adapter-pg.
// Proves, with the REAL adapter error shape, that a (documentId, versionNumber) collision is
// detected and retried. Kept separate from document-version.integration.test.ts so this
// deterministic, lock-based test does not lengthen or destabilize that long suite.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-dv-collision-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";
const VERSION_INDEX = "document_versions_documentId_versionNumber_key";

// ─── Helpers (same lock-synchronization approach as the AUTHZ-02 / DATA-04 tests) ─────────

const repository = new DocumentVersionRepository();

function uniqueName(label: string): string {
  return `${TEST_PREFIX}${label}-${randomUUID()}`;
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
 * Polls PostgreSQL until a backend is waiting on a lock held by `blockerPid` (pg_blocking_pids).
 * Fails fast if the tracked operation settles first (it never blocked), or after `timeoutMs`.
 */
async function waitUntilBlockedBy(
  blockerPid: number,
  operation: { settled: boolean },
  timeoutMs = 20_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (operation.settled) {
      throw new Error("The operation settled without ever blocking on the held lock");
    }
    const rows = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting
      FROM pg_stat_activity
      WHERE ${blockerPid}::int = ANY(pg_blocking_pids(pid))
    `;
    if ((rows[0]?.waiting ?? 0) > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Timed out waiting for the operation to block on the held lock");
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
  // Workspaces cascade documents (content, versions).
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Seed ────────────────────────────────────────────────────────────────────

let workspaceId: string;
let userId: string;

/** A document whose history already holds version 1. */
async function createDocumentWithV1(label: string): Promise<string> {
  const document = await prisma.document.create({
    data: { workspaceId, name: uniqueName(label), createdById: userId },
  });
  await prisma.documentVersion.create({
    data: { documentId: document.id, versionNumber: 1, content: { v: 1 }, createdById: userId },
  });
  return document.id;
}

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();

  const user = await prisma.user.create({
    data: {
      email: `${uniqueName("user")}@test.local`,
      name: "collision",
      passwordHash: PASSWORD_HASH,
      isEmailVerified: true,
      verifiedAt: new Date(),
    },
  });
  userId = user.id;
  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  workspaceId = workspace.id;
  await prisma.workspaceMembership.create({
    data: { workspaceId, userId, role: WorkspaceRole.OWNER },
  });
}, 60_000);

afterAll(async () => {
  await deleteTestData();
}, 30_000);

describe("Version-number collision retry with the real Prisma 7 adapter (DATA-01)", { timeout: 60_000 }, () => {
  it("the adapter reports the version collision as P2002 with the named index in driverAdapterError", async () => {
    const documentId = await createDocumentWithV1("shape");

    const error = await prisma.documentVersion
      .create({ data: { documentId, versionNumber: 1, content: { duplicate: true }, createdById: userId } })
      .then(
        () => {
          throw new Error("Expected the duplicate insert to fail");
        },
        (e: unknown) => e,
      );

    expect(error).toBeInstanceOf(Prisma.PrismaClientKnownRequestError);
    const known = error as Prisma.PrismaClientKnownRequestError;
    expect(known.code).toBe("P2002");
    // The shape isVersionNumberConflict relies on; no legacy `target` is provided
    expect(known.meta?.target).toBeUndefined();
    const driverAdapterError = known.meta?.driverAdapterError as {
      cause?: { kind?: string; constraint?: { index?: string } };
    };
    expect(driverAdapterError.cause?.kind).toBe("UniqueConstraintViolation");
    expect(driverAdapterError.cause?.constraint?.index).toBe(VERSION_INDEX);
  });

  it("a createVersion that collides with a concurrently committed version retries and takes the next number", async () => {
    const documentId = await createDocumentWithV1("collide");
    await warmConnectionPool();

    // Competing writer: insert version 2 and hold it uncommitted. A second insert of
    // (documentId, 2) must wait on this transaction at the unique index.
    const blocker = holdTransaction((tx) =>
      tx.documentVersion.create({
        data: { documentId, versionNumber: 2, content: { by: "competitor" }, createdById: userId },
      }),
    );

    let creation: Promise<Awaited<ReturnType<DocumentVersionRepository["createVersion"]>>> | undefined;
    try {
      const blockerPid = await blocker.locked;

      // createVersion cannot see the uncommitted row: it computes 2 and its insert blocks.
      creation = repository.createVersion(documentId, { by: "createVersion" }, userId);
      creation.catch(() => undefined); // observed below
      const state = trackSettlement(creation);

      await waitUntilBlockedBy(blockerPid, state);
      expect(state.settled).toBe(false);
    } finally {
      blocker.release(); // the competitor commits version 2 → createVersion's insert fails (23505)
    }
    await blocker.done;

    // The real adapter error was recognized: the repository re-read the latest number and retried.
    const result = await creation!;
    expect(result.status).toBe("SUCCESS");
    if (result.status === "SUCCESS") {
      expect(result.data.versionNumber).toBe(3);
      expect(result.data.content).toEqual({ by: "createVersion" });
    }

    const versions = await prisma.documentVersion.findMany({
      where: { documentId },
      orderBy: { versionNumber: "asc" },
      select: { versionNumber: true, content: true },
    });
    expect(versions).toEqual([
      { versionNumber: 1, content: { v: 1 } },
      { versionNumber: 2, content: { by: "competitor" } },
      { versionNumber: 3, content: { by: "createVersion" } },
    ]);
  });
});

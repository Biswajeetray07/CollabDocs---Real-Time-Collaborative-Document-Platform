import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { initSocketServer, closeSocketServer, getIO, getUserRoom } from "../../lib/socket.js";
import { socketConnectionHandlers } from "../../socket-handlers.js";
import { signAccessToken } from "../../lib/jwt.js";
import { getWorkspaceChatRoom } from "./workspace-chat.socket.js";
import { MembershipService } from "../memberships/membership.service.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { membershipSocketEmitter } from "../memberships/membership.socket-emitter.js";
import { Prisma, WorkspaceRole } from "../../generated/prisma/client.js";

// ---------------------------------------------------------------------------
// RT-01 integration — real PostgreSQL, real Socket.IO server and clients; nothing is mocked.
//
// chat:join locks the membership row FOR KEY SHARE and joins the room while the lock is held;
// membership removal locks the row FOR UPDATE, deletes it and evicts sockets after commit.
// Each test makes one side hold its lock in an open transaction, starts the other side,
// proves with pg_blocking_pids that it is waiting on that lock, then releases and checks the
// outcome. No sleeps decide the interleaving.
//
// - A, removal first: a held transaction takes removeMember's FOR UPDATE lock; the real
//   chat:join (sent by a real client) is shown to wait on it; the membership is deleted and
//   committed and the real post-commit eviction runs; the join then finds no row.
// - B, join first: a held transaction runs chat:join's own steps in chat:join's order (FOR KEY
//   SHARE lock, then socket.join on the member's real server-side socket) and stays open; the
//   real removeMember is shown to wait on it; once released, the removal commits and its real
//   eviction removes the socket, which then receives no further chat broadcast.
//
// Tests in this file run sequentially; each seeds its own uniquely named workspace and users.
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-rt01-";
const PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

// ─── Fixtures ────────────────────────────────────────────────────────────────

const membershipService = new MembershipService();

let httpServer: http.Server;
let baseUrl: string;
const openClients: ClientSocket[] = [];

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

/** Workspace with OWNER `owner` and EDITOR `member`. */
async function seedWorkspace() {
  const [owner, member] = await Promise.all([createUser("owner"), createUser("member")]);
  const workspace = await prisma.workspace.create({ data: { name: uniqueName("workspace") } });
  await prisma.workspaceMembership.create({
    data: { workspaceId: workspace.id, userId: owner.id, role: WorkspaceRole.OWNER },
  });
  const memberMembership = await prisma.workspaceMembership.create({
    data: { workspaceId: workspace.id, userId: member.id, role: WorkspaceRole.EDITOR },
  });
  return { owner, member, workspace, memberMembershipId: memberMembership.id };
}

function connectSocket(userId: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = ioClient(baseUrl, {
      auth: { token: signAccessToken({ userId, tv: 0 }) },
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
    });
    openClients.push(client);
    client.once("connect", () => resolve(client));
    client.once("connect_error", (err) => reject(err));
  });
}

/** User IDs of the server-side sockets currently in the workspace chat room. */
async function chatRoomUserIds(workspaceId: string): Promise<string[]> {
  const sockets = await getIO().in(getWorkspaceChatRoom(workspaceId)).fetchSockets();
  return sockets.map((socket) => socket.data.userId as string);
}

async function deleteTestData(): Promise<void> {
  // Workspaces cascade memberships, document-access overrides and chats
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

// ─── Lock helpers (same approach as the AUTHZ-02 / DATA-08 integration tests) ─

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

// ─── Lifecycle ───────────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();

  httpServer = http.createServer();
  initSocketServer(httpServer, undefined, socketConnectionHandlers);
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
}, 60_000);

afterEach(() => {
  for (const client of openClients.splice(0)) client.disconnect();
});

afterAll(async () => {
  await closeSocketServer(); // also closes the HTTP server
  await deleteTestData();
}, 60_000);

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("RT-01 — chat:join vs membership removal (real PostgreSQL, real Socket.IO)", { timeout: 90_000 }, () => {
  it("A — removal locks first: the join waits on the lock, then finds no membership and never enters the room", async () => {
    const s = await seedWorkspace();
    const memberClient = await connectSocket(s.member.id);
    await warmConnectionPool();

    // removeMember's first step on the target: lock the membership row FOR UPDATE, held open
    const removal = holdTransaction(async (tx) => {
      const locked = await membershipRepository.lockMembershipForUpdate(
        s.workspace.id,
        s.member.id,
        tx,
      );
      expect(locked).toEqual({ id: s.memberMembershipId });
    });
    const removalPid = await removal.locked;

    let joinAck: Promise<any> | undefined;
    try {
      // The real chat:join from the member's real client
      joinAck = memberClient.timeout(30_000).emitWithAck("chat:join", { workspaceId: s.workspace.id });
      const joinState = trackSettlement(joinAck);

      // The join's FOR KEY SHARE lock is provably waiting on the removal's FOR UPDATE lock
      await waitForBackendBlockedBy(removalPid, [joinState]);

      // Complete the removal: delete the membership and commit
      removal.release(async (tx) => {
        await tx.workspaceMembership.delete({ where: { id: s.memberMembershipId } });
      });
      await removal.done;
    } finally {
      removal.release();
    }

    // removeMember's post-commit eviction (real emitter, real Socket.IO server)
    await membershipSocketEmitter.emitMembershipRevoked(s.member.id, s.workspace.id, "REMOVED");

    await expect(joinAck).resolves.toEqual({
      success: false,
      error: { code: "NOT_FOUND", message: "Workspace not found" },
    });
    expect(await chatRoomUserIds(s.workspace.id)).not.toContain(s.member.id);
    const [memberServerSocket] = await getIO().in(getUserRoom(s.member.id)).fetchSockets();
    expect(memberServerSocket!.rooms.has(getWorkspaceChatRoom(s.workspace.id))).toBe(false);
  });

  it("B — join locks first: the removal waits, then evicts the socket, which receives no later broadcast", async () => {
    const s = await seedWorkspace();
    const room = getWorkspaceChatRoom(s.workspace.id);
    const memberClient = await connectSocket(s.member.id);
    const ownerClient = await connectSocket(s.owner.id);

    // The owner joins through the real handler (control recipient for the broadcast below)
    await expect(
      ownerClient.timeout(15_000).emitWithAck("chat:join", { workspaceId: s.workspace.id }),
    ).resolves.toMatchObject({ success: true });
    await warmConnectionPool();

    const [memberServerSocket] = await getIO().in(getUserRoom(s.member.id)).fetchSockets();
    expect(memberServerSocket).toBeDefined();

    // chat:join's own transaction steps, in its order, held open after the join:
    // lock the membership FOR KEY SHARE, then join the room on the member's server socket
    const join = holdTransaction(async (tx) => {
      const membership = await membershipRepository.lockMembershipForKeyShare(
        s.workspace.id,
        s.member.id,
        tx,
      );
      expect(membership).toEqual({ id: s.memberMembershipId, role: WorkspaceRole.EDITOR });
      await memberServerSocket!.join(room);
    });
    const joinPid = await join.locked;

    let removal: Promise<{ message: string }> | undefined;
    try {
      expect(await chatRoomUserIds(s.workspace.id)).toContain(s.member.id);

      // The real removeMember: its FOR UPDATE lock provably waits on the join's lock
      removal = membershipService.removeMember(s.owner.id, s.workspace.id, s.member.id);
      const removalState = trackSettlement(removal);
      await waitForBackendBlockedBy(joinPid, [removalState]);
    } finally {
      join.release();
    }
    await join.done;

    // The removal now commits and runs its post-commit eviction before resolving
    await expect(removal).resolves.toEqual({ message: "Member removed successfully" });

    const inRoom = await chatRoomUserIds(s.workspace.id);
    expect(inRoom).not.toContain(s.member.id);
    expect(inRoom).toContain(s.owner.id);
    await expect(
      prisma.workspaceMembership.findUnique({ where: { id: s.memberMembershipId } }),
    ).resolves.toBeNull();

    // A later chat broadcast reaches the owner but not the removed member
    const memberReceived: unknown[] = [];
    memberClient.on("chat:message:created", (payload) => memberReceived.push(payload));
    const ownerReceived = new Promise((resolve) => ownerClient.once("chat:message:created", resolve));

    getIO().to(room).emit("chat:message:created", { probe: "after-removal" });
    await expect(ownerReceived).resolves.toEqual({ probe: "after-removal" });

    // Socket.IO preserves per-connection ordering: any event emitted to the member before this
    // acknowledgement would already have arrived
    await memberClient.timeout(15_000).emitWithAck("chat:leave", { workspaceId: s.workspace.id });
    expect(memberReceived).toEqual([]);
  });
});

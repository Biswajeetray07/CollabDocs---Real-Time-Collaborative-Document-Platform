import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { initSocketServer, closeSocketServer } from "../../lib/socket.js";
import { socketConnectionHandlers, collaborationSessions } from "../../socket-handlers.js";
import { signAccessToken } from "../../lib/jwt.js";
import { documentRepository } from "../documents/document.repository.js";
import { recentDocumentRepository } from "./recent-document.repository.js";

// ---------------------------------------------------------------------------
// Recent documents end to end: real HTTP app and Socket.IO server on one port, real
// PostgreSQL (the test branch, guarded by assertTestDatabaseSafety). Nothing is mocked.
// Each test creates its own users, workspaces and documents; afterAll removes them
// (workspace cascade + users by email prefix).
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-recent-";
const TEST_PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

let httpServer: http.Server;
let baseUrl: string;
const clients: ClientSocket[] = [];

// ─── Fixtures ────────────────────────────────────────────────────────────────

async function createUser(label: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`,
      passwordHash: TEST_PASSWORD_HASH,
      name: `Recent ${label}`,
    },
  });
  return user.id;
}

async function createWorkspace(label: string, memberIds: string[]): Promise<string> {
  const workspace = await prisma.workspace.create({
    data: { name: `${TEST_PREFIX}${label}-${Date.now()}` },
  });
  await prisma.workspaceMembership.createMany({
    data: memberIds.map((userId, index) => ({
      workspaceId: workspace.id,
      userId,
      role: index === 0 ? "OWNER" : "EDITOR",
    })),
  });
  return workspace.id;
}

async function createDocument(workspaceId: string, ownerId: string, name: string): Promise<string> {
  const document = await documentRepository.create({ workspaceId, name, createdById: ownerId });
  return document.id;
}

// ─── HTTP / socket helpers ───────────────────────────────────────────────────

function authHeader(userId: string) {
  return { Authorization: `Bearer ${signAccessToken({ userId })}` };
}

async function openContent(userId: string, documentId: string): Promise<void> {
  const res = await fetch(`${baseUrl}/api/documents/${documentId}/content`, {
    headers: authHeader(userId),
  });
  expect(res.status).toBe(200);
}

async function getRecent(userId: string, query = ""): Promise<any[]> {
  const res = await fetch(`${baseUrl}/api/documents/recent${query}`, {
    headers: authHeader(userId),
  });
  expect(res.status).toBe(200);
  return (await res.json()).data;
}

async function connect(userId: string): Promise<ClientSocket> {
  const client = ioClient(baseUrl, {
    auth: { token: signAccessToken({ userId }) },
    transports: ["websocket"],
    autoConnect: false,
    reconnection: false,
  });
  clients.push(client);
  await new Promise<void>((resolve, reject) => {
    client.once("connect", () => resolve());
    client.once("connect_error", (err) => reject(err));
    client.connect();
  });
  return client;
}

function emitAck(client: ClientSocket, event: string, payload: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`No ack for ${event}`)), 10_000);
    client.emit(event, payload, (response: unknown) => {
      clearTimeout(timer);
      resolve(response);
    });
  });
}

async function waitFor(check: () => Promise<boolean>, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Condition not met in time");
}

function visit(userId: string, documentId: string) {
  return prisma.documentVisit.findUnique({
    where: { userId_documentId: { userId, documentId } },
  });
}

/** Recording is fire-and-forget; wait until the row exists. */
async function waitForVisit(userId: string, documentId: string): Promise<void> {
  await waitFor(async () => (await visit(userId, documentId)) !== null);
}

function setOpenedAt(userId: string, documentId: string, lastOpenedAt: Date) {
  return prisma.documentVisit.update({
    where: { userId_documentId: { userId, documentId } },
    data: { lastOpenedAt },
  });
}

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

// ─── Setup / teardown ────────────────────────────────────────────────────────

beforeAll(async () => {
  assertTestDatabaseSafety();

  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });

  httpServer = http.createServer(app);
  initSocketServer(httpServer, undefined, socketConnectionHandlers);
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  baseUrl = `http://localhost:${(httpServer.address() as AddressInfo).port}`;
}, 60_000);

afterEach(() => {
  for (const client of clients) {
    if (client.connected) client.disconnect();
  }
  clients.length = 0;
});

afterAll(async () => {
  await collaborationSessions.shutdown();
  await closeSocketServer();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));

  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}, 60_000);

// =============================================================================

describe("Recent documents (real database)", () => {
  it("reading content records a visit; the list is per user, newest first, and honours limit", async () => {
    const reader = await createUser("reader");
    const other = await createUser("other");
    const workspaceId = await createWorkspace("ws", [reader, other]);
    const older = await createDocument(workspaceId, reader, "Older");
    const newer = await createDocument(workspaceId, reader, "Newer");

    await openContent(reader, older);
    await openContent(reader, newer);
    await waitForVisit(reader, older);
    await waitForVisit(reader, newer);
    await setOpenedAt(reader, older, minutesAgo(10));
    await setOpenedAt(reader, newer, minutesAgo(5));

    const recent = await getRecent(reader);
    expect(recent.map((item) => item.name)).toEqual(["Newer", "Older"]);
    expect(recent[0]).toMatchObject({
      id: newer,
      type: "DOCUMENT",
      workspaceId,
      workspaceName: expect.stringContaining(TEST_PREFIX),
      folderId: null,
    });

    expect((await getRecent(reader, "?limit=1")).map((item) => item.id)).toEqual([newer]);
    expect(await getRecent(other)).toEqual([]);
  }, 30_000);

  it("joining a document live records a visit", async () => {
    const editor = await createUser("live");
    const workspaceId = await createWorkspace("live-ws", [editor]);
    const documentId = await createDocument(workspaceId, editor, "Live");

    const client = await connect(editor);
    expect(await emitAck(client, "doc:join", { documentId })).toMatchObject({ success: true });
    await waitForVisit(editor, documentId);

    expect((await getRecent(editor)).map((item) => item.id)).toEqual([documentId]);
  }, 30_000);

  it("rewrites the time at most once a minute per document", async () => {
    const user = await createUser("throttle");
    const workspaceId = await createWorkspace("throttle-ws", [user]);
    const documentId = await createDocument(workspaceId, user, "Throttle");

    await recentDocumentRepository.recordOpen(user, documentId);

    // Opened 30 seconds ago: a new open within the minute leaves the time unchanged
    const recent = new Date(Date.now() - 30_000);
    await setOpenedAt(user, documentId, recent);
    await recentDocumentRepository.recordOpen(user, documentId);
    expect((await visit(user, documentId))?.lastOpenedAt.getTime()).toBe(recent.getTime());

    // Opened 5 minutes ago: the next open moves it forward
    const stale = minutesAgo(5);
    await setOpenedAt(user, documentId, stale);
    await recentDocumentRepository.recordOpen(user, documentId);
    expect((await visit(user, documentId))!.lastOpenedAt.getTime()).toBeGreaterThan(
      stale.getTime() + 60_000,
    );
  }, 30_000);

  it("hides documents from a workspace the user no longer belongs to", async () => {
    const owner = await createUser("owner");
    const leaver = await createUser("leaver");
    const keptWorkspace = await createWorkspace("kept", [leaver]);
    const leftWorkspace = await createWorkspace("left", [owner, leaver]);
    const kept = await createDocument(keptWorkspace, leaver, "Kept");
    const left = await createDocument(leftWorkspace, owner, "Left");

    await openContent(leaver, kept);
    await openContent(leaver, left);
    await waitForVisit(leaver, kept);
    await waitForVisit(leaver, left);
    expect((await getRecent(leaver)).map((item) => item.id).sort()).toEqual([kept, left].sort());

    await prisma.workspaceMembership.deleteMany({
      where: { workspaceId: leftWorkspace, userId: leaver },
    });

    expect((await getRecent(leaver)).map((item) => item.id)).toEqual([kept]);
  }, 30_000);

  it("deleting a document removes it from the list", async () => {
    const user = await createUser("deleter");
    const workspaceId = await createWorkspace("delete-ws", [user]);
    const documentId = await createDocument(workspaceId, user, "Doomed");

    await openContent(user, documentId);
    await waitForVisit(user, documentId);

    await prisma.document.delete({ where: { id: documentId } });

    expect(await visit(user, documentId)).toBeNull();
    expect(await getRecent(user)).toEqual([]);
  }, 30_000);
});

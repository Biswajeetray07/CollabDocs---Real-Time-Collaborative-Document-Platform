import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { initSocketServer, closeSocketServer, getIO, getUserRoom } from "../../lib/socket.js";
import { socketConnectionHandlers, collaborationSessions } from "../../socket-handlers.js";
import { signAccessToken } from "../../lib/jwt.js";
import { documentRepository } from "../documents/document.repository.js";

// ---------------------------------------------------------------------------
// PATCH /api/users/me end to end: real HTTP app and Socket.IO server on one port, real
// PostgreSQL (the test branch, guarded by assertTestDatabaseSafety). Nothing is mocked.
// Fixtures are removed in afterAll (workspace cascade + users by email prefix).
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-profile-";
const TEST_PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";

let workspaceId: string;
let httpServer: http.Server;
let baseUrl: string;
const clients: ClientSocket[] = [];

async function createUser(label: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`,
      passwordHash: TEST_PASSWORD_HASH,
      name: `Profile ${label}`,
    },
  });
  return user.id;
}

function patchName(userId: string, name: unknown) {
  return fetch(`${baseUrl}/api/users/me`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${signAccessToken({ userId })}`,
    },
    body: JSON.stringify({ name }),
  });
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

function nextEvent<T = any>(client: ClientSocket, event: string, timeoutMs = 10_000): Promise<T> {
  return new Promise((resolve, reject) => {
    const onEvent = (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    };
    const timer = setTimeout(() => {
      client.off(event, onEvent);
      reject(new Error(`Timed out waiting for "${event}"`));
    }, timeoutMs);
    client.once(event, onEvent);
  });
}

function bytes(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new Error("Expected binary data");
}

/** Sends `presence` as the user's cursor and returns the state the other client received. */
async function sendPresence(
  sender: ClientSocket,
  receiver: ClientSocket,
  documentId: string,
  presence: Awareness,
  seen: Awareness,
) {
  const arrived = nextEvent(receiver, "awareness:update");
  expect(
    await emitAck(sender, "awareness:update", {
      documentId,
      update: encodeAwarenessUpdate(presence, [presence.clientID]),
    }),
  ).toEqual({ success: true, data: { documentId } });
  applyAwarenessUpdate(seen, bytes((await arrived).update), "server");
  return seen.getStates().get(presence.clientID);
}

beforeAll(async () => {
  assertTestDatabaseSafety();

  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });

  const workspace = await prisma.workspace.create({ data: { name: `${TEST_PREFIX}workspace` } });
  workspaceId = workspace.id;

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

  if (workspaceId) {
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}, 60_000);

// =============================================================================

describe("PATCH /api/users/me (real database)", () => {
  it("saves the trimmed name and refreshes it on every open socket of the user", async () => {
    const userId = await createUser("renamer");
    await connect(userId);
    await connect(userId);

    const res = await patchName(userId, "  Renamed User  ");
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.data).toMatchObject({ id: userId, name: "Renamed User" });

    const row = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(row.name).toBe("Renamed User");

    const sockets = await getIO().in(getUserRoom(userId)).fetchSockets();
    expect(sockets).toHaveLength(2);
    for (const socket of sockets) {
      expect(socket.data.user.name).toBe("Renamed User");
    }
  }, 30_000);

  it("rejects an invalid name with 400 and leaves the stored name unchanged", async () => {
    const userId = await createUser("invalid");

    const res = await patchName(userId, "A");

    expect(res.status).toBe(400);
    const row = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    expect(row.name).toBe("Profile invalid");
  }, 30_000);

  it("collaborators see the new name on the user's next cursor update, without reconnecting", async () => {
    const renamerId = await createUser("presence-renamer");
    const watcherId = await createUser("presence-watcher");
    await prisma.workspaceMembership.createMany({
      data: [
        { workspaceId, userId: renamerId, role: "OWNER" },
        { workspaceId, userId: watcherId, role: "VIEWER" },
      ],
    });
    const document = await documentRepository.create({
      workspaceId,
      name: `${TEST_PREFIX}doc-${Date.now()}`,
      createdById: renamerId,
    });

    const renamer = await connect(renamerId);
    const watcher = await connect(watcherId);
    for (const client of [renamer, watcher]) {
      expect(await emitAck(client, "doc:join", { documentId: document.id })).toMatchObject({
        success: true,
      });
    }

    const presence = new Awareness(new Y.Doc());
    const seen = new Awareness(new Y.Doc());
    seen.setLocalState(null);

    presence.setLocalState({ user: { color: "#00aa00" }, cursor: { anchor: 1, head: 1 } });
    expect(await sendPresence(renamer, watcher, document.id, presence, seen)).toMatchObject({
      user: { id: renamerId, name: "Profile presence-renamer" },
    });

    expect((await patchName(renamerId, "Fresh Name")).status).toBe(200);

    presence.setLocalState({ user: { color: "#00aa00" }, cursor: { anchor: 2, head: 2 } });
    expect(await sendPresence(renamer, watcher, document.id, presence, seen)).toEqual({
      user: { id: renamerId, name: "Fresh Name", color: "#00aa00" },
      cursor: { anchor: 2, head: 2 },
    });

    presence.destroy();
    seen.destroy();
  }, 30_000);
});

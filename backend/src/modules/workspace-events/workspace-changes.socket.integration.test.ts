import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { prisma } from "../../lib/prisma.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { initSocketServer, closeSocketServer } from "../../lib/socket.js";
import { socketConnectionHandlers } from "../../socket-handlers.js";
import { signAccessToken } from "../../lib/jwt.js";
import { folderService } from "../folders/folder.service.js";
import { workspaceService } from "../workspace/workspace.service.js";
import {
  registerWorkspaceChangeNotifier,
  WORKSPACE_CHANGED_EVENT,
  type WorkspaceChangedPayload,
} from "./workspace-changes.js";
import { socketWorkspaceChangeNotifier } from "./workspace-changes.socket-notifier.js";

// ---------------------------------------------------------------------------
// Live lists end to end: real Socket.IO server and clients, real services, real PostgreSQL
// (the test branch, guarded by assertTestDatabaseSafety). Run sequentially with the other
// integration suites (npm run test:integration).
// ---------------------------------------------------------------------------

const TEST_PREFIX = "integ-ws-changes-";
const TEST_PASSWORD_HASH = "$2b$10$placeholder_hash_for_integration_tests";
/** How long to wait before concluding that an event did NOT arrive. */
const SILENCE_MS = 750;

let ownerId: string;
let viewerId: string;
let outsiderId: string;
let workspaceId: string;

let httpServer: http.Server;
let port: number;
let unregisterNotifier: () => void;
const clients: ClientSocket[] = [];

async function createUser(label: string): Promise<string> {
  const user = await prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${label}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@test.local`,
      passwordHash: TEST_PASSWORD_HASH,
      name: `Changes ${label}`,
    },
  });
  return user.id;
}

async function connect(userId: string): Promise<ClientSocket> {
  const client = ioClient(`http://localhost:${port}`, {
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

/** Every workspace:changed this client receives, in order. */
function collect(client: ClientSocket): WorkspaceChangedPayload[] {
  const received: WorkspaceChangedPayload[] = [];
  client.on(WORKSPACE_CHANGED_EVENT, (payload: WorkspaceChangedPayload) => received.push(payload));
  return received;
}

async function waitFor(check: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Condition not met in time");
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeAll(async () => {
  assertTestDatabaseSafety();

  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });

  ownerId = await createUser("owner");
  viewerId = await createUser("viewer");
  outsiderId = await createUser("outsider");

  const workspace = await prisma.workspace.create({ data: { name: `${TEST_PREFIX}workspace` } });
  workspaceId = workspace.id;
  await prisma.workspaceMembership.createMany({
    data: [
      { workspaceId, userId: ownerId, role: "OWNER" },
      { workspaceId, userId: viewerId, role: "VIEWER" },
    ],
  });

  unregisterNotifier = registerWorkspaceChangeNotifier(socketWorkspaceChangeNotifier);

  httpServer = http.createServer();
  initSocketServer(httpServer, undefined, socketConnectionHandlers);
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  port = (httpServer.address() as AddressInfo).port;
}, 60_000);

afterEach(() => {
  for (const client of clients) {
    if (client.connected) client.disconnect();
  }
  clients.length = 0;
});

afterAll(async () => {
  unregisterNotifier?.();
  await closeSocketServer();
  await new Promise<void>((resolve) => httpServer.close(() => resolve()));

  if (workspaceId) {
    await prisma.workspace.deleteMany({ where: { id: workspaceId } });
  }
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}, 60_000);

describe("workspace:changed over Socket.IO (real database)", { timeout: 30_000 }, () => {
  it("creating a folder tells every member's open tabs (tree), and no one outside", async () => {
    const ownerTab = collect(await connect(ownerId));
    const viewerTab1 = collect(await connect(viewerId));
    const viewerTab2 = collect(await connect(viewerId));
    const outsiderTab = collect(await connect(outsiderId));

    await folderService.createFolder(workspaceId, ownerId, {
      name: `${TEST_PREFIX}folder-${Date.now()}`,
    });

    const expected = { workspaceId, scopes: ["tree"] };
    await waitFor(() => ownerTab.length > 0 && viewerTab1.length > 0 && viewerTab2.length > 0);
    expect(ownerTab).toEqual([expected]);
    expect(viewerTab1).toEqual([expected]);
    expect(viewerTab2).toEqual([expected]);

    await pause(SILENCE_MS);
    expect(outsiderTab).toEqual([]);
  });

  it("renaming the workspace tells members (workspace scope)", async () => {
    const viewerTab = collect(await connect(viewerId));

    await workspaceService.updateWorkspace(workspaceId, ownerId, {
      name: `${TEST_PREFIX}renamed-${Date.now()}`,
    });

    await waitFor(() => viewerTab.length > 0);
    expect(viewerTab).toEqual([{ workspaceId, scopes: ["workspace"] }]);
  });

  it("a refused change sends nothing", async () => {
    const ownerTab = collect(await connect(ownerId));

    // A viewer may not create folders
    await expect(
      folderService.createFolder(workspaceId, viewerId, { name: `${TEST_PREFIX}nope` }),
    ).rejects.toThrow();

    await pause(SILENCE_MS);
    expect(ownerTab).toEqual([]);
  });
});

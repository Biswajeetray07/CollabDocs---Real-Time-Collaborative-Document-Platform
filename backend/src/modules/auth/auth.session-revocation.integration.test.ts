import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import app from "../../app.js";
import { prisma } from "../../lib/prisma.js";
import { env } from "../../config/env.js";
import { assertTestDatabaseSafety } from "../../test/assert-test-database.js";
import { initSocketServer, closeSocketServer, getIO } from "../../lib/socket.js";
import { socketConnectionHandlers } from "../../socket-handlers.js";
import { getWorkspaceChatRoom } from "../workspace-chat/workspace-chat.socket.js";
import { hashPassword } from "../../lib/password.js";
import { hashToken } from "../../lib/jwt.js";
import { authRepository } from "./auth.repository.js";
import { emailService } from "../../service/email/email.service.js";
import { WorkspaceRole } from "../../generated/prisma/client.js";

// ---------------------------------------------------------------------------
// SEC-04 integration — real PostgreSQL, real HTTP stack, real Socket.IO server
// and clients. Only email delivery is mocked (to capture the reset code).
// ---------------------------------------------------------------------------

vi.mock("../../service/email/email.service.js", () => ({
  emailService: {
    sendVerificationOTP: vi.fn(),
    sendPasswordResetOTP: vi.fn(),
  },
}));

const mockEmail = vi.mocked(emailService);

const TEST_PREFIX = "integ-sec04-";
const PASSWORD = "original-password-1";
const NEW_PASSWORD = "replacement-password-2";

// ─── Server lifecycle ────────────────────────────────────────────────────────

let httpServer: http.Server;
let baseUrl: string;
const openClients: ClientSocket[] = [];

async function deleteTestData(): Promise<void> {
  await prisma.workspace.deleteMany({ where: { name: { startsWith: TEST_PREFIX } } });
  await prisma.user.deleteMany({ where: { email: { startsWith: TEST_PREFIX } } });
}

beforeAll(async () => {
  assertTestDatabaseSafety();
  await deleteTestData();

  httpServer = http.createServer(app);
  initSocketServer(httpServer, undefined, socketConnectionHandlers);
  await new Promise<void>((resolve) => httpServer.listen(0, resolve));
  baseUrl = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
}, 30_000);

afterEach(() => {
  for (const client of openClients.splice(0)) client.disconnect();
  vi.restoreAllMocks();
});

afterAll(async () => {
  await closeSocketServer(); // also closes the HTTP server
  await deleteTestData();
}, 30_000);

// ─── Helpers ─────────────────────────────────────────────────────────────────

async function createUser(label: string) {
  return prisma.user.create({
    data: {
      email: `${TEST_PREFIX}${label}-${randomUUID()}@test.local`,
      name: label,
      passwordHash: await hashPassword(PASSWORD),
      isEmailVerified: true,
      verifiedAt: new Date(),
    },
  });
}

async function createSharedWorkspace(userIds: string[]) {
  const workspace = await prisma.workspace.create({
    data: { name: `${TEST_PREFIX}workspace-${randomUUID()}` },
  });
  await prisma.workspaceMembership.createMany({
    data: userIds.map((userId, i) => ({
      workspaceId: workspace.id,
      userId,
      role: i === 0 ? WorkspaceRole.OWNER : WorkspaceRole.EDITOR,
    })),
  });
  return workspace;
}

function refreshCookieFrom(res: Response): string {
  const cookie = res.headers.getSetCookie().find((c) => c.startsWith("refreshToken="));
  if (!cookie) throw new Error("No refreshToken cookie in response");
  return cookie.slice("refreshToken=".length, cookie.indexOf(";"));
}

/** Logs in like a separate device; returns its access token and refresh cookie. */
async function login(email: string, password = PASSWORD) {
  const res = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status).toBe(200);
  const body = await res.json();
  return { accessToken: body.data.accessToken as string, refreshToken: refreshCookieFrom(res) };
}

async function meStatus(accessToken: string): Promise<number> {
  const res = await fetch(`${baseUrl}/api/users/me`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  return res.status;
}

async function postRefresh(refreshToken: string) {
  return fetch(`${baseUrl}/api/auth/refresh`, {
    method: "POST",
    headers: { Cookie: `refreshToken=${refreshToken}` },
  });
}

function connectSocket(accessToken: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = ioClient(baseUrl, {
      auth: { token: accessToken },
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
    });
    openClients.push(client);
    client.once("connect", () => resolve(client));
    client.once("connect_error", (err) => reject(err));
  });
}

async function joinChat(client: ClientSocket, workspaceId: string) {
  const ack = await client.timeout(5000).emitWithAck("chat:join", { workspaceId });
  expect(ack.success).toBe(true);
}

/**
 * Starts listening for the server-initiated disconnect immediately (so it is never
 * missed), without a deadline. Apply the deadline with `within()` only after the
 * triggering request has completed: slow database round-trips must not eat into it.
 */
function captureDisconnect(client: ClientSocket): Promise<string> {
  return new Promise((resolve) => {
    if (!client.connected) return resolve("already disconnected");
    client.once("disconnect", (reason) => resolve(reason));
  });
}

async function within<T>(promise: Promise<T>, timeoutMs = 5000): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("socket was not disconnected")), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const settle = (ms = 300) => new Promise((resolve) => setTimeout(resolve, ms));

async function tokenVersionOf(userId: string): Promise<number> {
  return (await prisma.user.findUniqueOrThrow({ where: { id: userId } })).tokenVersion;
}

// ─── Tests ───────────────────────────────────────────────────────────────────

describe("SEC-04 — access-token and socket revocation (real PostgreSQL + Socket.IO)", { timeout: 30_000 }, () => {
  it("password change: rejects old access tokens on every device, disconnects every socket of the user, leaves other users connected", async () => {
    const user = await createUser("changer");
    const other = await createUser("bystander");
    const workspace = await createSharedWorkspace([user.id, other.id]);

    const deviceA = await login(user.email);
    const deviceB = await login(user.email);
    const otherSession = await login(other.email);

    const tab1 = await connectSocket(deviceA.accessToken);
    const tab2 = await connectSocket(deviceA.accessToken);
    const deviceBSocket = await connectSocket(deviceB.accessToken);
    const otherSocket = await connectSocket(otherSession.accessToken);
    for (const s of [tab1, tab2, deviceBSocket, otherSocket]) await joinChat(s, workspace.id);

    const disconnected = Promise.all([tab1, tab2, deviceBSocket].map(captureDisconnect));

    const res = await fetch(`${baseUrl}/api/auth/change-password`, {
      method: "PATCH",
      headers: { Authorization: `Bearer ${deviceA.accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ currentPassword: PASSWORD, newPassword: NEW_PASSWORD }),
    });
    expect(res.status).toBe(200);

    // Every socket of the user (2 tabs + another device) is force-disconnected by the server
    expect(await within(disconnected)).toEqual(["io server disconnect", "io server disconnect", "io server disconnect"]);

    // Old access tokens from both devices are rejected immediately
    expect(await meStatus(deviceA.accessToken)).toBe(401);
    expect(await meStatus(deviceB.accessToken)).toBe(401);
    expect(await tokenVersionOf(user.id)).toBe(1);
    expect(await prisma.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);

    // The other user in the same chat room is untouched
    await settle();
    expect(otherSocket.connected).toBe(true);
    const roomSockets = await getIO().in(getWorkspaceChatRoom(workspace.id)).fetchSockets();
    expect(roomSockets.map((s) => s.data.userId)).toEqual([other.id]);
    expect(await meStatus(otherSession.accessToken)).toBe(200);
    expect(await tokenVersionOf(other.id)).toBe(0);

    // A stale token cannot open a new socket
    await expect(connectSocket(deviceA.accessToken)).rejects.toThrow("Access token has been revoked");

    // Logging in again with the new password yields a working token and socket
    const fresh = await login(user.email, NEW_PASSWORD);
    expect(await meStatus(fresh.accessToken)).toBe(200);
    expect((await connectSocket(fresh.accessToken)).connected).toBe(true);
  });

  it("password reset: rejects old access tokens and disconnects all sockets of the user", async () => {
    const user = await createUser("resetter");
    const deviceA = await login(user.email);
    const deviceB = await login(user.email);
    const sockets = [
      await connectSocket(deviceA.accessToken),
      await connectSocket(deviceA.accessToken),
      await connectSocket(deviceB.accessToken),
    ];
    const disconnected = Promise.all(sockets.map(captureDisconnect));

    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email }),
    });
    const otp = mockEmail.sendPasswordResetOTP.mock.calls.at(-1)![2];

    const res = await fetch(`${baseUrl}/api/auth/reset-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email, otp, newPassword: NEW_PASSWORD }),
    });
    expect(res.status).toBe(200);

    expect(await within(disconnected)).toEqual(["io server disconnect", "io server disconnect", "io server disconnect"]);
    expect(await meStatus(deviceA.accessToken)).toBe(401);
    expect(await meStatus(deviceB.accessToken)).toBe(401);
    expect(await tokenVersionOf(user.id)).toBe(1);

    const fresh = await login(user.email, NEW_PASSWORD);
    expect(await meStatus(fresh.accessToken)).toBe(200);
  });

  it("refresh-token reuse: revokes all sessions, rejects old access tokens and disconnects sockets, with the existing error", async () => {
    const user = await createUser("reused");
    const device = await login(user.email);

    const rotated = await postRefresh(device.refreshToken);
    expect(rotated.status).toBe(200);
    const refreshedAccessToken = (await rotated.json()).data.accessToken as string;
    const socket = await connectSocket(refreshedAccessToken);
    const disconnected = captureDisconnect(socket);

    // Age the rotated-out session past the 15s grace window, then replay its token
    await prisma.session.update({
      where: { tokenHash: hashToken(device.refreshToken) },
      data: { revokedAt: new Date(Date.now() - 20_000) },
    });
    const replay = await postRefresh(device.refreshToken);
    const body = await replay.json();

    expect(replay.status).toBe(401);
    expect(body.error.message).toContain("Refresh token reuse detected");
    expect(await within(disconnected)).toBe("io server disconnect");
    expect(await meStatus(device.accessToken)).toBe(401);
    expect(await meStatus(refreshedAccessToken)).toBe(401);
    expect(await tokenVersionOf(user.id)).toBe(1);
    expect(await prisma.session.count({ where: { userId: user.id, revokedAt: null } })).toBe(0);
  });

  it("ordinary logout stays single-device: no version bump, other device and sockets keep working", async () => {
    const user = await createUser("logout");
    const deviceA = await login(user.email);
    const deviceB = await login(user.email);
    const socketA = await connectSocket(deviceA.accessToken);
    const socketB = await connectSocket(deviceB.accessToken);

    const res = await fetch(`${baseUrl}/api/auth/logout`, {
      method: "POST",
      headers: { Cookie: `refreshToken=${deviceA.refreshToken}` },
    });
    expect(res.status).toBe(200);

    await settle();
    expect(await tokenVersionOf(user.id)).toBe(0);
    expect(socketA.connected).toBe(true);
    expect(socketB.connected).toBe(true);
    expect(await meStatus(deviceB.accessToken)).toBe(200);
    expect((await postRefresh(deviceB.refreshToken)).status).toBe(200);
    // Accepted limitation: device A's access token remains usable until its normal expiry
    expect(await meStatus(deviceA.accessToken)).toBe(200);
    // ...but device A's refresh session is gone
    expect((await postRefresh(deviceA.refreshToken)).status).toBe(401);
  });

  it("legacy access token without tv works at version 0 and is rejected after a bump", async () => {
    const user = await createUser("legacy");
    const legacy = jwt.sign({ userId: user.id, typ: "access" }, env.JWT_ACCESS_SECRET, {
      expiresIn: "15m",
    });

    expect(await meStatus(legacy)).toBe(200);
    expect((await connectSocket(legacy)).connected).toBe(true);

    await authRepository.revokeAllUserSessions(user.id);

    expect(await meStatus(legacy)).toBe(401);
    await expect(connectSocket(legacy)).rejects.toThrow("Access token has been revoked");
  });

  it("a transaction that fails after the version bump leaves no increment behind", async () => {
    const user = await createUser("rollback");
    const originalHash = user.passwordHash;

    // Inject a failure on the session-revocation step, which runs after the
    // password/version update inside updatePasswordAndRevokeSessions' real transaction.
    const realTransaction = prisma.$transaction.bind(prisma) as (...args: any[]) => Promise<unknown>;
    vi.spyOn(prisma, "$transaction").mockImplementationOnce(((fn: any, opts?: any) =>
      realTransaction(
        (tx: any) =>
          fn(
            new Proxy(tx, {
              get(target, prop, receiver) {
                if (prop !== "session") return Reflect.get(target, prop, receiver);
                return new Proxy(target.session, {
                  get(sessionTarget, sessionProp, sessionReceiver) {
                    if (sessionProp === "updateMany") {
                      return async () => {
                        throw new Error("injected failure after version bump");
                      };
                    }
                    return Reflect.get(sessionTarget, sessionProp, sessionReceiver);
                  },
                });
              },
            }),
          ),
        opts,
      )) as any);

    await expect(
      authRepository.updatePasswordAndRevokeSessions(user.id, await hashPassword(NEW_PASSWORD)),
    ).rejects.toThrow("injected failure after version bump");

    const after = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(after.tokenVersion).toBe(0);
    expect(after.passwordHash).toBe(originalHash);
  });

  it("two concurrent resets with the same code increment the version exactly once", async () => {
    const user = await createUser("double-reset");
    await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: user.email }),
    });
    const otp = mockEmail.sendPasswordResetOTP.mock.calls.at(-1)![2];

    const statuses = (
      await Promise.all(
        [1, 2].map(() =>
          fetch(`${baseUrl}/api/auth/reset-password`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: user.email, otp, newPassword: NEW_PASSWORD }),
          }),
        ),
      )
    ).map((r) => r.status);

    expect(statuses.sort()).toEqual([200, 400]);
    expect(await tokenVersionOf(user.id)).toBe(1);
  });
});

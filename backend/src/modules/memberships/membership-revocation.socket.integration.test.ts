import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { initSocketServer, closeSocketServer, getIO, getUserRoom } from "../../lib/socket.js";
import { socketConnectionHandlers } from "../../socket-handlers.js";
import { getWorkspaceChatRoom } from "../workspace-chat/workspace-chat.socket.js";
import { signAccessToken } from "../../lib/jwt.js";
import { MembershipService } from "./membership.service.js";
import { membershipRepository } from "./membership.repository.js";
import { documentAccessRepository } from "../document-access/document-access.repository.js";
import { userRepository } from "../user/user.repository.js";
import { prisma } from "../../lib/prisma.js";
import { WorkspaceRole } from "../../generated/prisma/client.js";
import type { WorkspaceMembershipRevokedPayload } from "./membership.socket-emitter.js";

// ─── Mock Database and Persistence Repositories Only ─────────────────────────
// Notice: Socket.IO server, room adapter, and MembershipSocketEmitter are NOT mocked.
const fakeTx = { _isFakeTx: true };

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    $transaction: vi.fn(async (callback: any) => callback(fakeTx)),
  },
}));

vi.mock("./membership.repository.js", () => ({
  membershipRepository: {
    findMembership: vi.fn(),
    deleteMembership: vi.fn(),
    lockMembershipForUpdate: vi.fn(),
    // RT-01: chat:join locks the membership row (FOR KEY SHARE) before joining
    lockMembershipForKeyShare: vi.fn(),
  },
}));

vi.mock("../document-access/document-access.repository.js", () => ({
  documentAccessRepository: {
    deleteByUserAndWorkspace: vi.fn(),
  },
}));

vi.mock("../user/user.repository.js", () => ({
  userRepository: {
    findById: vi.fn(),
  },
}));

const mockPrisma = vi.mocked(prisma);
const mockMemberRepo = vi.mocked(membershipRepository);
const mockDocAccessRepo = vi.mocked(documentAccessRepository);
const mockUserRepo = vi.mocked(userRepository);

describe("Socket.IO Membership Revocation Integration — Step 4.6.7", () => {
  const OWNER_USER_ID = "00000000-0000-4000-8000-000000000001";
  const TARGET_USER_ID = "00000000-0000-4000-8000-000000000002";
  const UNAFFECTED_USER_ID = "00000000-0000-4000-8000-000000000003";

  const WORKSPACE_A_ID = "11111111-1111-4111-8111-111111111111";
  const WORKSPACE_B_ID = "22222222-2222-4222-8222-222222222222";

  let httpServer: http.Server;
  let port: number;
  let membershipService: MembershipService;
  const clientSockets: ClientSocket[] = [];

  // In-memory membership table mapping `${workspaceId}:${userId}` -> membership record
  const membershipsTable = new Map<string, any>();

  function registerMembership(userId: string, workspaceId: string, role: WorkspaceRole) {
    membershipsTable.set(`${workspaceId}:${userId}`, {
      id: `membership-${workspaceId}-${userId}`,
      workspaceId,
      userId,
      role,
      createdAt: new Date(),
      updatedAt: new Date(),
      user: {
        id: userId,
        email: `${userId}@example.com`,
        name: `User ${userId}`,
      },
    });
  }

  function createClient(token: string): ClientSocket {
    const socket = ioClient(`http://localhost:${port}`, {
      auth: { token },
      transports: ["websocket"],
      autoConnect: false,
      reconnection: false,
    });
    clientSockets.push(socket);
    return socket;
  }

  function connectClient(client: ClientSocket): Promise<void> {
    return new Promise((resolve, reject) => {
      client.on("connect", () => resolve());
      client.on("connect_error", (err) => reject(err));
      client.connect();
    });
  }

  function joinChatRoom(client: ClientSocket, workspaceId: string): Promise<any> {
    return new Promise((resolve, reject) => {
      client.emit("chat:join", { workspaceId }, (response: any) => {
        if (response?.success) {
          resolve(response.data);
        } else {
          reject(
            new Error(response?.error?.message || "Failed to join workspace chat room"),
          );
        }
      });
    });
  }

  function waitForEvent<T = any>(
    socket: ClientSocket,
    event: string,
    timeoutMs = 3000,
  ): Promise<T> {
    return new Promise((resolve, reject) => {
      let timer: NodeJS.Timeout;

      const onEvent = (data: T) => {
        clearTimeout(timer);
        resolve(data);
      };

      timer = setTimeout(() => {
        socket.off(event, onEvent);
        reject(
          new Error(
            `Timed out waiting for socket event: "${event}" after ${timeoutMs}ms`,
          ),
        );
      }, timeoutMs);

      socket.once(event, onEvent);
    });
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    membershipsTable.clear();

    // Default mock implementations for persistence operations
    mockPrisma.$transaction.mockImplementation(async (callback: any) => callback(fakeTx));
    mockDocAccessRepo.deleteByUserAndWorkspace.mockResolvedValue(0);
    mockMemberRepo.deleteMembership.mockResolvedValue({ success: true } as any);

    mockMemberRepo.findMembership.mockImplementation(
      async (workspaceId: string, userId: string) => {
        return membershipsTable.get(`${workspaceId}:${userId}`) ?? null;
      },
    );
    mockMemberRepo.lockMembershipForKeyShare.mockImplementation(
      async (workspaceId: string, userId: string) => {
        const membership = membershipsTable.get(`${workspaceId}:${userId}`);
        return membership ? { id: membership.id, role: membership.role } : null;
      },
    );

    mockUserRepo.findById.mockImplementation(async (id: string) => ({
      id,
      email: `${id}@example.com`,
      name: `User ${id}`,
      isEmailVerified: true,
      createdAt: new Date(),
      tokenVersion: 0,
    }));

    // Instantiate MembershipService with real MembershipSocketEmitter
    membershipService = new MembershipService();

    // Initialize real HTTP and Socket.IO server on ephemeral port
    httpServer = http.createServer();
    initSocketServer(httpServer, undefined, socketConnectionHandlers);
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const addr = httpServer.address() as AddressInfo;
    port = addr.port;
  });

  afterEach(async () => {
    // 1. Disconnect all tracked client connections
    for (const client of clientSockets) {
      if (client.connected) {
        client.disconnect();
      }
    }
    clientSockets.length = 0;

    // 2. Shut down Socket.IO server and Node HTTP server cleanly
    await closeSocketServer();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  // =========================================================================
  // Scenario A — Member Removed
  // =========================================================================
  describe("Scenario A — Member removed (removeMember)", () => {
    it("evicts all target user's sockets from workspace chat and emits REMOVED to personal room", async () => {
      registerMembership(OWNER_USER_ID, WORKSPACE_A_ID, WorkspaceRole.OWNER);
      registerMembership(TARGET_USER_ID, WORKSPACE_A_ID, WorkspaceRole.EDITOR);

      const targetToken = signAccessToken({ userId: TARGET_USER_ID });
      const clientTab1 = createClient(targetToken);
      const clientTab2 = createClient(targetToken);

      await Promise.all([connectClient(clientTab1), connectClient(clientTab2)]);

      const io = getIO();
      const userRoom = getUserRoom(TARGET_USER_ID);
      const chatRoomA = getWorkspaceChatRoom(WORKSPACE_A_ID);

      // Verify both sockets joined their personal user room upon authentication
      const initialUserSockets = await io.in(userRoom).fetchSockets();
      expect(initialUserSockets.length).toBe(2);
      const socketIds = initialUserSockets.map((s) => s.id);
      expect(socketIds).toContain(clientTab1.id);
      expect(socketIds).toContain(clientTab2.id);

      // Join both sockets to workspace chat room
      await Promise.all([
        joinChatRoom(clientTab1, WORKSPACE_A_ID),
        joinChatRoom(clientTab2, WORKSPACE_A_ID),
      ]);

      // Verify both sockets are in workspace chat room
      const initialChatSockets = await io.in(chatRoomA).fetchSockets();
      expect(initialChatSockets.length).toBe(2);
      expect(initialChatSockets.map((s) => s.id)).toContain(clientTab1.id);
      expect(initialChatSockets.map((s) => s.id)).toContain(clientTab2.id);

      // Register listeners on both clients BEFORE invoking service
      const revokedEventPromise1 = waitForEvent<WorkspaceMembershipRevokedPayload>(
        clientTab1,
        "workspace:membership:revoked",
      );
      const revokedEventPromise2 = waitForEvent<WorkspaceMembershipRevokedPayload>(
        clientTab2,
        "workspace:membership:revoked",
      );

      // Trigger member removal through MembershipService
      const result = await membershipService.removeMember(
        OWNER_USER_ID,
        WORKSPACE_A_ID,
        TARGET_USER_ID,
      );
      expect(result).toEqual({ message: "Member removed successfully" });

      // Verify both clients received revocation event with reason REMOVED
      const [payload1, payload2] = await Promise.all([
        revokedEventPromise1,
        revokedEventPromise2,
      ]);
      expect(payload1).toEqual({
        workspaceId: WORKSPACE_A_ID,
        reason: "REMOVED",
      });
      expect(payload2).toEqual({
        workspaceId: WORKSPACE_A_ID,
        reason: "REMOVED",
      });

      // Verify all sockets for target user have been evicted from the chat room
      const finalChatSockets = await io.in(chatRoomA).fetchSockets();
      expect(finalChatSockets.length).toBe(0);

      // Verify both sockets remain in personal user room
      const finalUserSockets = await io.in(userRoom).fetchSockets();
      expect(finalUserSockets.length).toBe(2);
      expect(finalUserSockets.map((s) => s.id)).toContain(clientTab1.id);
      expect(finalUserSockets.map((s) => s.id)).toContain(clientTab2.id);

      // Verify neither client socket was disconnected
      expect(clientTab1.connected).toBe(true);
      expect(clientTab2.connected).toBe(true);
    });
  });

  // =========================================================================
  // Scenario B — Member Leaves
  // =========================================================================
  describe("Scenario B — Member leaves (leaveWorkspace)", () => {
    it("evicts all user's sockets from workspace chat and emits LEFT to personal room", async () => {
      registerMembership(TARGET_USER_ID, WORKSPACE_A_ID, WorkspaceRole.EDITOR);

      const targetToken = signAccessToken({ userId: TARGET_USER_ID });
      const clientTab1 = createClient(targetToken);
      const clientTab2 = createClient(targetToken);

      await Promise.all([connectClient(clientTab1), connectClient(clientTab2)]);

      const io = getIO();
      const userRoom = getUserRoom(TARGET_USER_ID);
      const chatRoomA = getWorkspaceChatRoom(WORKSPACE_A_ID);

      // Join both sockets to workspace chat room
      await Promise.all([
        joinChatRoom(clientTab1, WORKSPACE_A_ID),
        joinChatRoom(clientTab2, WORKSPACE_A_ID),
      ]);

      const initialChatSockets = await io.in(chatRoomA).fetchSockets();
      expect(initialChatSockets.length).toBe(2);

      // Register listeners before invoking service
      const revokedEventPromise1 = waitForEvent<WorkspaceMembershipRevokedPayload>(
        clientTab1,
        "workspace:membership:revoked",
      );
      const revokedEventPromise2 = waitForEvent<WorkspaceMembershipRevokedPayload>(
        clientTab2,
        "workspace:membership:revoked",
      );

      // Trigger voluntary departure through MembershipService
      const result = await membershipService.leaveWorkspace(
        TARGET_USER_ID,
        WORKSPACE_A_ID,
      );
      expect(result).toEqual({ message: "Successfully left the workspace" });

      // Verify both clients received revocation event with reason LEFT
      const [payload1, payload2] = await Promise.all([
        revokedEventPromise1,
        revokedEventPromise2,
      ]);
      expect(payload1).toEqual({
        workspaceId: WORKSPACE_A_ID,
        reason: "LEFT",
      });
      expect(payload2).toEqual({
        workspaceId: WORKSPACE_A_ID,
        reason: "LEFT",
      });

      // Verify both sockets left the chat room
      const finalChatSockets = await io.in(chatRoomA).fetchSockets();
      expect(finalChatSockets.length).toBe(0);

      // Verify personal room membership and connection state are preserved
      expect(clientTab1.connected).toBe(true);
      expect(clientTab2.connected).toBe(true);

      const finalUserSockets = await io.in(userRoom).fetchSockets();
      expect(finalUserSockets.length).toBe(2);
    });
  });

  // =========================================================================
  // Scenario C — Cross-Workspace Isolation
  // =========================================================================
  describe("Scenario C — Cross-workspace isolation", () => {
    it("evicts socket from affected workspace only and leaves other workspace rooms intact", async () => {
      registerMembership(OWNER_USER_ID, WORKSPACE_A_ID, WorkspaceRole.OWNER);
      registerMembership(TARGET_USER_ID, WORKSPACE_A_ID, WorkspaceRole.EDITOR);
      registerMembership(TARGET_USER_ID, WORKSPACE_B_ID, WorkspaceRole.VIEWER);

      const targetToken = signAccessToken({ userId: TARGET_USER_ID });
      const client = createClient(targetToken);
      await connectClient(client);

      const io = getIO();
      const chatRoomA = getWorkspaceChatRoom(WORKSPACE_A_ID);
      const chatRoomB = getWorkspaceChatRoom(WORKSPACE_B_ID);

      // Join chat rooms in both Workspace A and Workspace B
      await joinChatRoom(client, WORKSPACE_A_ID);
      await joinChatRoom(client, WORKSPACE_B_ID);

      // Verify socket is present in both workspace rooms
      const chatSocketsA = await io.in(chatRoomA).fetchSockets();
      const chatSocketsB = await io.in(chatRoomB).fetchSockets();
      expect(chatSocketsA.map((s) => s.id)).toContain(client.id);
      expect(chatSocketsB.map((s) => s.id)).toContain(client.id);

      // Register listener before removal
      const revokedEventPromise = waitForEvent<WorkspaceMembershipRevokedPayload>(
        client,
        "workspace:membership:revoked",
      );

      // Remove target user from Workspace A only
      await membershipService.removeMember(
        OWNER_USER_ID,
        WORKSPACE_A_ID,
        TARGET_USER_ID,
      );

      // Verify socket leaves Workspace A's chat room
      const chatSocketsAAfter = await io.in(chatRoomA).fetchSockets();
      expect(chatSocketsAAfter.map((s) => s.id)).not.toContain(client.id);

      // Verify socket REMAINS in Workspace B's chat room
      const chatSocketsBAfter = await io.in(chatRoomB).fetchSockets();
      expect(chatSocketsBAfter.map((s) => s.id)).toContain(client.id);

      // Verify the revocation event explicitly specifies Workspace A only
      const payload = await revokedEventPromise;
      expect(payload).toEqual({
        workspaceId: WORKSPACE_A_ID,
        reason: "REMOVED",
      });
    });
  });

  // =========================================================================
  // Scenario D — Other Users Remain Unaffected
  // =========================================================================
  describe("Scenario D — Other users remain unaffected", () => {
    it("evicts target user while peer member remains in chat room without receiving revocation event", async () => {
      registerMembership(OWNER_USER_ID, WORKSPACE_A_ID, WorkspaceRole.OWNER);
      registerMembership(TARGET_USER_ID, WORKSPACE_A_ID, WorkspaceRole.EDITOR);
      registerMembership(UNAFFECTED_USER_ID, WORKSPACE_A_ID, WorkspaceRole.VIEWER);

      const targetToken = signAccessToken({ userId: TARGET_USER_ID });
      const unaffectedToken = signAccessToken({ userId: UNAFFECTED_USER_ID });

      const clientTarget = createClient(targetToken);
      const clientUnaffected = createClient(unaffectedToken);

      await Promise.all([connectClient(clientTarget), connectClient(clientUnaffected)]);

      const io = getIO();
      const chatRoomA = getWorkspaceChatRoom(WORKSPACE_A_ID);

      // Both users join Workspace A's chat room
      await Promise.all([
        joinChatRoom(clientTarget, WORKSPACE_A_ID),
        joinChatRoom(clientUnaffected, WORKSPACE_A_ID),
      ]);

      const initialSockets = await io.in(chatRoomA).fetchSockets();
      expect(initialSockets.length).toBe(2);
      expect(initialSockets.map((s) => s.id)).toContain(clientTarget.id);
      expect(initialSockets.map((s) => s.id)).toContain(clientUnaffected.id);

      // Register revocation listener for target user
      const targetRevokedPromise = waitForEvent<WorkspaceMembershipRevokedPayload>(
        clientTarget,
        "workspace:membership:revoked",
      );

      // Monitor unaffected user for unexpected events (registered BEFORE removal)
      let unexpectedRevocationPayload: unknown = null;
      const onUnexpectedRevocation = (payload: unknown) => {
        unexpectedRevocationPayload = payload;
      };
      clientUnaffected.on("workspace:membership:revoked", onUnexpectedRevocation);

      // Remove target user
      await membershipService.removeMember(
        OWNER_USER_ID,
        WORKSPACE_A_ID,
        TARGET_USER_ID,
      );

      // Verify target user received event
      const targetPayload = await targetRevokedPromise;
      expect(targetPayload).toEqual({
        workspaceId: WORKSPACE_A_ID,
        reason: "REMOVED",
      });

      // Bounded observation window: verify unaffected peer receives no revocation event
      await new Promise<void>((resolve, reject) => {
        let timer: NodeJS.Timeout;

        const immediateFailure = (data: unknown) => {
          clearTimeout(timer);
          clientUnaffected.off("workspace:membership:revoked", onUnexpectedRevocation);
          clientUnaffected.off("workspace:membership:revoked", immediateFailure);
          reject(
            new Error(
              `Unaffected peer received unexpected workspace:membership:revoked during observation period: ${JSON.stringify(data)}`,
            ),
          );
        };

        if (unexpectedRevocationPayload !== null) {
          clientUnaffected.off("workspace:membership:revoked", onUnexpectedRevocation);
          return reject(
            new Error(
              `Unaffected peer received unexpected workspace:membership:revoked: ${JSON.stringify(unexpectedRevocationPayload)}`,
            ),
          );
        }

        timer = setTimeout(() => {
          clientUnaffected.off("workspace:membership:revoked", onUnexpectedRevocation);
          clientUnaffected.off("workspace:membership:revoked", immediateFailure);
          if (unexpectedRevocationPayload !== null) {
            reject(
              new Error(
                `Unaffected peer received unexpected workspace:membership:revoked: ${JSON.stringify(unexpectedRevocationPayload)}`,
              ),
            );
          } else {
            resolve();
          }
        }, 150);

        clientUnaffected.once("workspace:membership:revoked", immediateFailure);
      });

      // Verify target user was evicted from chat room
      const finalSockets = await io.in(chatRoomA).fetchSockets();
      expect(finalSockets.map((s) => s.id)).not.toContain(clientTarget.id);

      // Verify unaffected peer user remains in chat room and connected
      expect(finalSockets.map((s) => s.id)).toContain(clientUnaffected.id);
      expect(clientUnaffected.connected).toBe(true);
    });
  });
});


import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import http from "node:http";
import type { Socket } from "socket.io";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import {
  registerWorkspaceChatSocketHandlers,
  getWorkspaceChatRoom,
  safeAck,
} from "./workspace-chat.socket.js";
import {
  MembershipRepository,
  membershipRepository,
} from "../memberships/membership.repository.js";
import { userRepository } from "../user/user.repository.js";
import { initSocketServer, closeSocketServer } from "../../lib/socket.js";
import { socketConnectionHandlers } from "../../socket-handlers.js";
import { signAccessToken } from "../../lib/jwt.js";
import { prisma } from "../../lib/prisma.js";
import { WorkspaceRole } from "../../generated/prisma/client.js";

describe("Workspace Chat Socket — Step 4.4 Room Authorization & Join/Leave", () => {
  const MOCK_USER_ID = "00000000-0000-4000-8000-000000000001";
  const MOCK_WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
  const CANONICAL_ROOM = `workspace:${MOCK_WORKSPACE_ID}:chat`;

  let mockMembershipRepo: MembershipRepository;
  // RT-01: chat:join runs its membership lock and room join in db.$transaction
  const fakeTx = { __fakeTx: true };
  let transactionMock: ReturnType<typeof vi.fn>;
  let mockDb: typeof prisma;

  function createMockSocket(userId?: string): {
    socket: Socket;
    joinMock: ReturnType<typeof vi.fn>;
    leaveMock: ReturnType<typeof vi.fn>;
    listeners: Record<string, ((...args: any[]) => void)[]>;
  } {
    const listeners: Record<string, ((...args: any[]) => void)[]> = {};
    const joinMock = vi.fn().mockImplementation(async (room: string) => {
      (socket.rooms as Set<string>).add(room);
    });
    const leaveMock = vi.fn().mockImplementation(async (room: string) => {
      (socket.rooms as Set<string>).delete(room);
    });

    const socket = {
      id: "mock-socket-id",
      connected: true,
      data: {
        userId: userId !== undefined ? userId : MOCK_USER_ID,
      },
      rooms: new Set<string>(["mock-socket-id"]),
      join: joinMock,
      leave: leaveMock,
      on: vi.fn((event: string, callback: (...args: any[]) => void) => {
        listeners[event] = listeners[event] || [];
        listeners[event].push(callback);
        return socket;
      }),
      emit: vi.fn(),
    } as unknown as Socket;

    return { socket, joinMock, leaveMock, listeners };
  }

  function createMockMembership(
    role: WorkspaceRole,
    workspaceId = MOCK_WORKSPACE_ID,
    userId = MOCK_USER_ID,
  ) {
    return {
      id: "membership-1",
      workspaceId,
      userId,
      role,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
      user: {
        id: userId,
        email: "member@example.com",
        name: "Test Member",
      },
    };
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockMembershipRepo = {
      lockMembershipForKeyShare: vi.fn(),
    } as unknown as MembershipRepository;
    transactionMock = vi.fn(async (callback: (tx: unknown) => unknown) => callback(fakeTx));
    mockDb = { $transaction: transactionMock } as unknown as typeof prisma;
  });

  // =========================================================================
  // 1. Mandatory Requirement 1: Membership Authorization (All 4 Roles)
  // =========================================================================
  describe("Mandatory 1: Membership Authorization & Role Support", () => {
    it.each([
      [WorkspaceRole.OWNER],
      [WorkspaceRole.ADMIN],
      [WorkspaceRole.EDITOR],
      [WorkspaceRole.VIEWER],
    ])("allows active member with role %s to join the room", async (role) => {
      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockResolvedValue(
        createMockMembership(role),
      );

      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      const joinHandler = listeners["chat:join"][0];

      await joinHandler({ workspaceId: MOCK_WORKSPACE_ID }, ack);

      expect(mockMembershipRepo.lockMembershipForKeyShare).toHaveBeenCalledWith(
        MOCK_WORKSPACE_ID,
        MOCK_USER_ID,
        fakeTx,
      );
      expect(joinMock).toHaveBeenCalledTimes(1);
      expect(joinMock).toHaveBeenCalledWith(CANONICAL_ROOM);
      expect(socket.rooms.has(CANONICAL_ROOM)).toBe(true);

      expect(ack).toHaveBeenCalledWith({
        success: true,
        data: {
          room: CANONICAL_ROOM,
          workspaceId: MOCK_WORKSPACE_ID,
          role,
        },
      });
    });

    it("rejects non-members with NOT_FOUND ('Workspace not found') using anti-enumeration", async () => {
      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockResolvedValue(null);

      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      const joinHandler = listeners["chat:join"][0];

      await joinHandler({ workspaceId: MOCK_WORKSPACE_ID }, ack);

      expect(joinMock).not.toHaveBeenCalled();
      expect(socket.rooms.has(CANONICAL_ROOM)).toBe(false);
      expect(ack).toHaveBeenCalledWith({
        success: false,
        error: {
          code: "NOT_FOUND",
          message: "Workspace not found",
        },
      });
    });

    it("rejects revoked memberships where the membership lock finds no row", async () => {
      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockResolvedValue(null);

      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      await listeners["chat:join"][0]({ workspaceId: MOCK_WORKSPACE_ID }, ack);

      expect(joinMock).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledWith({
        success: false,
        error: {
          code: "NOT_FOUND",
          message: "Workspace not found",
        },
      });
    });

    it("does not introduce unnecessary role-specific authorization branches", async () => {
      // Confirms any membership with valid role can join without special branching
      const roles = [
        WorkspaceRole.OWNER,
        WorkspaceRole.ADMIN,
        WorkspaceRole.EDITOR,
        WorkspaceRole.VIEWER,
      ];

      for (const role of roles) {
        vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockResolvedValue(
          createMockMembership(role),
        );
        const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
        registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

        const ack = vi.fn();
        await listeners["chat:join"][0]({ workspaceId: MOCK_WORKSPACE_ID }, ack);

        expect(joinMock).toHaveBeenCalledWith(CANONICAL_ROOM);
        expect(ack).toHaveBeenCalledWith(
          expect.objectContaining({
            success: true,
            data: expect.objectContaining({ role }),
          }),
        );
      }
    });
  });

  // =========================================================================
  // 2. Mandatory Requirement 2: Idempotent chat:leave
  // =========================================================================
  describe("Mandatory 2: Idempotent chat:leave", () => {
    it("leaves the workspace chat room using server-constructed room name", async () => {
      const { socket, leaveMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      // Pre-add to room
      socket.rooms.add(CANONICAL_ROOM);
      expect(socket.rooms.has(CANONICAL_ROOM)).toBe(true);

      const ack = vi.fn();
      const leaveHandler = listeners["chat:leave"][0];

      await leaveHandler({ workspaceId: MOCK_WORKSPACE_ID }, ack);

      expect(leaveMock).toHaveBeenCalledTimes(1);
      expect(leaveMock).toHaveBeenCalledWith(CANONICAL_ROOM);
      expect(socket.rooms.has(CANONICAL_ROOM)).toBe(false);

      expect(ack).toHaveBeenCalledWith({
        success: true,
        data: {
          room: CANONICAL_ROOM,
          workspaceId: MOCK_WORKSPACE_ID,
        },
      });
    });

    it("succeeds if the socket was never in the room", async () => {
      const { socket, leaveMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      expect(socket.rooms.has(CANONICAL_ROOM)).toBe(false);

      const ack = vi.fn();
      await listeners["chat:leave"][0]({ workspaceId: MOCK_WORKSPACE_ID }, ack);

      expect(leaveMock).toHaveBeenCalledWith(CANONICAL_ROOM);
      expect(ack).toHaveBeenCalledWith({
        success: true,
        data: {
          room: CANONICAL_ROOM,
          workspaceId: MOCK_WORKSPACE_ID,
        },
      });
    });

    it("repeated leave requests succeed without errors", async () => {
      const { socket, leaveMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack1 = vi.fn();
      const ack2 = vi.fn();
      const leaveHandler = listeners["chat:leave"][0];

      await leaveHandler({ workspaceId: MOCK_WORKSPACE_ID }, ack1);
      await leaveHandler({ workspaceId: MOCK_WORKSPACE_ID }, ack2);

      expect(leaveMock).toHaveBeenCalledTimes(2);
      expect(ack1).toHaveBeenCalledWith(
        expect.objectContaining({ success: true }),
      );
      expect(ack2).toHaveBeenCalledWith(
        expect.objectContaining({ success: true }),
      );
    });

    it("never allows client to supply arbitrary Socket.IO room names", async () => {
      const { socket, leaveMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      // Client attempts to pass a custom room name
      await listeners["chat:leave"][0](
        {
          workspaceId: MOCK_WORKSPACE_ID,
          room: "some-arbitrary-room-name",
        },
        ack,
      );

      // Strict schema rejects arbitrary payload properties
      expect(ack).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
        }),
      );
      expect(leaveMock).not.toHaveBeenCalled();
    });
  });

  // =========================================================================
  // 3. Mandatory Requirement 3: Safe Acknowledgement Handling
  // =========================================================================
  describe("Mandatory 3: Safe Acknowledgement Handling", () => {
    it("processes chat:join normally when no acknowledgement callback is supplied", async () => {
      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockResolvedValue(
        createMockMembership(WorkspaceRole.EDITOR),
      );

      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      // Call without passing ack callback; assert it completes safely and resolves to undefined
      await expect(
        listeners["chat:join"][0]({ workspaceId: MOCK_WORKSPACE_ID }),
      ).resolves.toBeUndefined();

      expect(joinMock).toHaveBeenCalledWith(CANONICAL_ROOM);
    });

    it("processes chat:leave normally when no acknowledgement callback is supplied", async () => {
      const { socket, leaveMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      await expect(
        listeners["chat:leave"][0]({ workspaceId: MOCK_WORKSPACE_ID }),
      ).resolves.toBeUndefined();

      expect(leaveMock).toHaveBeenCalledWith(CANONICAL_ROOM);
    });

    it("does not crash if an invalid non-function callback is passed", async () => {
      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockResolvedValue(
        createMockMembership(WorkspaceRole.VIEWER),
      );

      const { socket, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      // Pass object or number instead of function; verify safe completion
      await expect(
        listeners["chat:join"][0](
          { workspaceId: MOCK_WORKSPACE_ID },
          { not: "a function" },
        ),
      ).resolves.toBeUndefined();

      await expect(
        listeners["chat:leave"][0]({ workspaceId: MOCK_WORKSPACE_ID }, 12345),
      ).resolves.toBeUndefined();
    });

    it("catches synchronous errors thrown inside client's ack callback", () => {
      const badAck = vi.fn().mockImplementation(() => {
        throw new Error("Client callback error");
      });

      expect(() => {
        safeAck(badAck, { success: true, data: {} });
      }).not.toThrow();
      expect(badAck).toHaveBeenCalledTimes(1);
    });

    it("handles unexpected database error with INTERNAL_ERROR without leaking internals", async () => {
      const dbError = new Error("Connection pool timeout at pg-bouncer:5432");
      (dbError as any).code = "P1017";

      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockRejectedValue(dbError);

      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      await listeners["chat:join"][0]({ workspaceId: MOCK_WORKSPACE_ID }, ack);

      expect(joinMock).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledWith({
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Failed to join workspace chat room",
        },
      });

      // Must not leak internal SQL / error details
      const response = ack.mock.calls[0][0];
      expect(JSON.stringify(response)).not.toContain("Connection pool timeout");
      expect(JSON.stringify(response)).not.toContain("pg-bouncer");
    });
  });

  // =========================================================================
  // 4. Mandatory Requirement 4: Socket Lifecycle Safety (Alice Disconnects Race)
  // =========================================================================
  describe("Mandatory 4: Socket Lifecycle Safety During Asynchronous Authorization", () => {
    it("aborts room join if socket disconnects while database lookup is pending (deferred promise)", async () => {
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);

      // Deferred promise to keep findMembership pending until explicitly resolved
      let resolveLookup!: (value: any) => void;
      const lookupPromise = new Promise((resolve) => {
        resolveLookup = resolve;
      });

      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockReturnValue(
        lookupPromise as any,
      );

      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();

      // 1. Start chat:join (lookup remains pending)
      const joinPromise = listeners["chat:join"][0](
        { workspaceId: MOCK_WORKSPACE_ID },
        ack,
      );

      expect(mockMembershipRepo.lockMembershipForKeyShare).toHaveBeenCalledWith(
        MOCK_WORKSPACE_ID,
        MOCK_USER_ID,
        fakeTx,
      );

      // 2. Disconnect socket while lookup is still pending
      socket.connected = false;

      // 3. Resolve lookup with a valid active membership
      resolveLookup(createMockMembership(WorkspaceRole.EDITOR));

      // 4. Await handler and assert it completes safely
      await expect(joinPromise).resolves.toBeUndefined();

      // 5. Assert socket.join was never called
      expect(joinMock).not.toHaveBeenCalled();
      expect(socket.rooms.has(CANONICAL_ROOM)).toBe(false);

      // 6. Assert no success acknowledgement was sent
      expect(ack).not.toHaveBeenCalledWith(
        expect.objectContaining({ success: true }),
      );
      expect(ack).toHaveBeenCalledWith({
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Socket disconnected before room join could complete",
        },
      });
    });

    it("does not send success acknowledgement if socket disconnects after awaited join", async () => {
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);

      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockResolvedValue(
        createMockMembership(WorkspaceRole.EDITOR),
      );

      // Socket disconnects during/after join
      joinMock.mockImplementation(async (room: string) => {
        socket.connected = false;
      });

      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      await listeners["chat:join"][0]({ workspaceId: MOCK_WORKSPACE_ID }, ack);

      // Verify no success ack is sent
      expect(ack).not.toHaveBeenCalledWith(
        expect.objectContaining({ success: true }),
      );
      expect(ack).toHaveBeenCalledWith({
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Socket disconnected before room join could complete",
        },
      });
    });
  });

  // =========================================================================
  // 5. Payload Validation & Security
  // =========================================================================
  describe("Payload Validation & Security", () => {
    it("rejects non-UUID workspaceId with VALIDATION_ERROR", async () => {
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      await listeners["chat:join"][0]({ workspaceId: "invalid-uuid-123" }, ack);

      expect(joinMock).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({
            code: "VALIDATION_ERROR",
            message: "Invalid payload",
          }),
        }),
      );
    });

    it("rejects non-object or null payload with VALIDATION_ERROR", async () => {
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ackNull = vi.fn();
      await listeners["chat:join"][0](null, ackNull);
      expect(ackNull).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
        }),
      );

      const ackString = vi.fn();
      await listeners["chat:join"][0]("not-an-object", ackString);
      expect(ackString).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
        }),
      );

      expect(joinMock).not.toHaveBeenCalled();
    });

    it("rejects extra payload properties via strict schema", async () => {
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      // Client tries to inject unexpected field
      await listeners["chat:join"][0](
        {
          workspaceId: MOCK_WORKSPACE_ID,
          extraField: "injection",
        },
        ack,
      );

      expect(joinMock).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
        }),
      );
    });

    it("rejects chat:join containing arbitrary room payload and never calls socket.join", async () => {
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      await listeners["chat:join"][0](
        {
          workspaceId: MOCK_WORKSPACE_ID,
          room: "arbitrary-room",
        },
        ack,
      );

      expect(joinMock).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({
            code: "VALIDATION_ERROR",
            message: "Invalid payload",
          }),
        }),
      );
    });

    it("prevents user impersonation: strictly uses socket.data.userId and rejects payload injection", async () => {
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      // Client attempts to pass a spoofed userId
      await listeners["chat:join"][0](
        {
          workspaceId: MOCK_WORKSPACE_ID,
          userId: "00000000-0000-4000-8000-999999999999",
        },
        ack,
      );

      // Strict validation rejects unexpected properties
      expect(joinMock).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
        }),
      );
    });

    it("returns UNAUTHORIZED if socket.data.userId is missing", async () => {
      const { socket, joinMock, listeners } = createMockSocket(undefined);
      // Remove userId from socket.data
      delete (socket.data as any).userId;

      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      await listeners["chat:join"][0]({ workspaceId: MOCK_WORKSPACE_ID }, ack);

      expect(joinMock).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledWith({
        success: false,
        error: {
          code: "UNAUTHORIZED",
          message: "Unauthorized",
        },
      });
    });

    it("rejects chat:leave with invalid workspaceId", async () => {
      const { socket, leaveMock, listeners } = createMockSocket(MOCK_USER_ID);
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);

      const ack = vi.fn();
      await listeners["chat:leave"][0]({ workspaceId: "not-a-uuid" }, ack);

      expect(leaveMock).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({ code: "VALIDATION_ERROR" }),
        }),
      );
    });
  });

  // =========================================================================
  // RT-01: membership lock and room join in one transaction
  // =========================================================================
  describe("RT-01: chat:join joins the room while holding the membership lock", () => {
    function registerAndJoin(socket: Socket, listeners: Record<string, ((...args: any[]) => void)[]>) {
      registerWorkspaceChatSocketHandlers(socket, mockMembershipRepo, mockDb);
      const ack = vi.fn();
      return { ack, run: () => listeners["chat:join"][0]({ workspaceId: MOCK_WORKSPACE_ID }, ack) };
    }

    it("locks the membership, then joins, all before the transaction callback returns", async () => {
      const events: string[] = [];
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockImplementation(async () => {
        events.push("lock");
        return { id: "membership-1", role: WorkspaceRole.EDITOR };
      });
      joinMock.mockImplementation(async (room: string) => {
        events.push("join");
        (socket.rooms as Set<string>).add(room);
      });
      transactionMock.mockImplementation(async (callback: (tx: unknown) => unknown) => {
        const result = await callback(fakeTx);
        events.push("transaction callback returned");
        return result;
      });

      const { ack, run } = registerAndJoin(socket, listeners);
      await run();

      expect(events).toEqual(["lock", "join", "transaction callback returned"]);
      expect(mockMembershipRepo.lockMembershipForKeyShare).toHaveBeenCalledWith(
        MOCK_WORKSPACE_ID,
        MOCK_USER_ID,
        fakeTx,
      );
      expect(ack).toHaveBeenCalledWith({
        success: true,
        data: { room: CANONICAL_ROOM, workspaceId: MOCK_WORKSPACE_ID, role: WorkspaceRole.EDITOR },
      });
    });

    it("runs in one transaction with { maxWait: 10000, timeout: 10000 }", async () => {
      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockResolvedValue({
        id: "membership-1",
        role: WorkspaceRole.VIEWER,
      });
      const { socket, listeners } = createMockSocket(MOCK_USER_ID);

      const { run } = registerAndJoin(socket, listeners);
      await run();

      expect(transactionMock).toHaveBeenCalledTimes(1);
      expect(transactionMock).toHaveBeenCalledWith(expect.any(Function), {
        maxWait: 10000,
        timeout: 10000,
      });
    });

    it("a missing membership returns NOT_FOUND inside the transaction and never joins", async () => {
      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockResolvedValue(null);
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);

      const { ack, run } = registerAndJoin(socket, listeners);
      await run();

      expect(transactionMock).toHaveBeenCalledTimes(1);
      expect(joinMock).not.toHaveBeenCalled();
      expect(socket.rooms.has(CANONICAL_ROOM)).toBe(false);
      expect(ack).toHaveBeenCalledWith({
        success: false,
        error: { code: "NOT_FOUND", message: "Workspace not found" },
      });
    });

    it("a socket that disconnects while the lock is being acquired never joins", async () => {
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);
      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockImplementation(async () => {
        socket.connected = false;
        return { id: "membership-1", role: WorkspaceRole.EDITOR };
      });

      const { ack, run } = registerAndJoin(socket, listeners);
      await run();

      expect(joinMock).not.toHaveBeenCalled();
      expect(socket.rooms.has(CANONICAL_ROOM)).toBe(false);
      expect(ack).toHaveBeenCalledWith({
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Socket disconnected before room join could complete",
        },
      });
    });

    it("a transaction that fails to start returns INTERNAL_ERROR without joining or leaking details", async () => {
      transactionMock.mockRejectedValue(new Error("Transaction API error: Unable to start a transaction"));
      const { socket, joinMock, listeners } = createMockSocket(MOCK_USER_ID);

      const { ack, run } = registerAndJoin(socket, listeners);
      await run();

      expect(joinMock).not.toHaveBeenCalled();
      expect(ack).toHaveBeenCalledWith({
        success: false,
        error: { code: "INTERNAL_ERROR", message: "Failed to join workspace chat room" },
      });
      expect(JSON.stringify(ack.mock.calls)).not.toContain("Transaction API error");
    });

    it("a commit failure after the join leaves the room again and returns INTERNAL_ERROR", async () => {
      vi.spyOn(mockMembershipRepo, "lockMembershipForKeyShare").mockResolvedValue({
        id: "membership-1",
        role: WorkspaceRole.EDITOR,
      });
      transactionMock.mockImplementation(async (callback: (tx: unknown) => unknown) => {
        await callback(fakeTx);
        throw new Error("commit failed");
      });
      const { socket, joinMock, leaveMock, listeners } = createMockSocket(MOCK_USER_ID);

      const { ack, run } = registerAndJoin(socket, listeners);
      await run();

      expect(joinMock).toHaveBeenCalledWith(CANONICAL_ROOM);
      expect(leaveMock).toHaveBeenCalledWith(CANONICAL_ROOM);
      expect(socket.rooms.has(CANONICAL_ROOM)).toBe(false);
      expect(ack).toHaveBeenCalledWith({
        success: false,
        error: { code: "INTERNAL_ERROR", message: "Failed to join workspace chat room" },
      });
    });
  });

  // =========================================================================
  // 6. Canonical Room Name Helper
  // =========================================================================
  describe("getWorkspaceChatRoom helper", () => {
    it("generates the canonical workspace chat room format", () => {
      expect(getWorkspaceChatRoom("test-id")).toBe("workspace:test-id:chat");
      expect(getWorkspaceChatRoom(MOCK_WORKSPACE_ID)).toBe(CANONICAL_ROOM);
    });
  });

  // =========================================================================
  // 7. E2E Central Socket.IO Registration & Real Client Interaction
  // =========================================================================
  describe("E2E Central Socket.IO Registration & Client Interaction", () => {
    let httpServer: http.Server;
    let clientSocket: ClientSocket;
    let port: number;

    beforeEach(async () => {
      vi.spyOn(userRepository, "findById").mockResolvedValue({
        id: MOCK_USER_ID,
        email: "test@example.com",
        name: "Test User",
        isEmailVerified: true,
        createdAt: new Date(),
        tokenVersion: 0,
      });

      httpServer = http.createServer();
      initSocketServer(httpServer, undefined, socketConnectionHandlers);
      await new Promise<void>((resolve) => httpServer.listen(0, resolve));
      const addr = httpServer.address();
      port = typeof addr === "object" && addr ? addr.port : 0;
    });

    afterEach(async () => {
      vi.restoreAllMocks();
      if (clientSocket && clientSocket.connected) {
        clientSocket.disconnect();
      }
      await closeSocketServer();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    });

    it("registers chat:join and chat:leave on real socket connections through initSocketServer", async () => {
      // initSocketServer uses the default dependencies: stub the membership lock and the
      // transaction so no database is needed (RT-01)
      vi.spyOn(membershipRepository, "lockMembershipForKeyShare").mockResolvedValue({
        id: "membership-1",
        role: WorkspaceRole.EDITOR,
      });
      vi.spyOn(prisma, "$transaction").mockImplementation((async (callback: (tx: unknown) => unknown) =>
        callback(fakeTx)) as any);

      const token = signAccessToken({ userId: MOCK_USER_ID });
      clientSocket = ioClient(`http://localhost:${port}`, {
        auth: { token },
        transports: ["websocket"],
      });

      await new Promise<void>((resolve, reject) => {
        clientSocket.on("connect", () => resolve());
        clientSocket.on("connect_error", (err) => reject(err));
      });

      // Emit chat:join and verify real acknowledgement
      const joinResponse = await new Promise<any>((resolve) => {
        clientSocket.emit(
          "chat:join",
          { workspaceId: MOCK_WORKSPACE_ID },
          resolve,
        );
      });

      expect(joinResponse).toEqual({
        success: true,
        data: {
          room: CANONICAL_ROOM,
          workspaceId: MOCK_WORKSPACE_ID,
          role: "EDITOR",
        },
      });

      // Emit chat:leave and verify real acknowledgement
      const leaveResponse = await new Promise<any>((resolve) => {
        clientSocket.emit(
          "chat:leave",
          { workspaceId: MOCK_WORKSPACE_ID },
          resolve,
        );
      });

      expect(leaveResponse).toEqual({
        success: true,
        data: {
          room: CANONICAL_ROOM,
          workspaceId: MOCK_WORKSPACE_ID,
        },
      });
    });
  });
});

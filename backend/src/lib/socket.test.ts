import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  onTestFinished,
  type Mock,
} from "vitest";
import http from "node:http";
import { Server, Socket as ServerSocket } from "socket.io";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import {
  initSocketServer,
  closeSocketServer,
  getIO,
  getUserRoom,
  type SocketConnectionHandler,
} from "./socket.js";
import { signAccessToken } from "./jwt.js";
import { userRepository } from "../modules/user/user.repository.js";
import { membershipRepository } from "../modules/memberships/membership.repository.js";
import { prisma } from "./prisma.js";
import { WorkspaceRole } from "../generated/prisma/client.js";
import { logger } from "./logger.js";
import { socketConnectionHandlers } from "../socket-handlers.js";

describe("Socket.IO Infrastructure & Personal User Rooms — Step 4.6.3", () => {
  const USER_A_ID = "00000000-0000-4000-8000-000000000001";
  const USER_B_ID = "00000000-0000-4000-8000-000000000002";
  const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";

  let httpServer: http.Server;
  let port: number;
  const clientSockets: ClientSocket[] = [];
  /** MAINT-04: records which sockets reached the connection handlers. */
  let connectionProbe: Mock<SocketConnectionHandler>;
  /**
   * The list passed to initSocketServer: the production handlers plus the probe. The server
   * reads it on every connection, so a test may add a handler before connecting.
   */
  let connectionHandlers: SocketConnectionHandler[];

  function createClient(token?: string, extraAuth?: Record<string, unknown>): ClientSocket {
    const authPayload = token !== undefined ? { token, ...extraAuth } : { ...extraAuth };
    const socket = ioClient(`http://localhost:${port}`, {
      auth: authPayload,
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

  beforeEach(async () => {
    vi.clearAllMocks();

    vi.spyOn(userRepository, "findById").mockImplementation(async (id: string) => {
      if (id === USER_A_ID) {
        return {
          id: USER_A_ID,
          email: "user_a@example.com",
          name: "User A",
          isEmailVerified: true,
          createdAt: new Date(),
          tokenVersion: 0,
        };
      }
      if (id === USER_B_ID) {
        return {
          id: USER_B_ID,
          email: "user_b@example.com",
          name: "User B",
          isEmailVerified: true,
          createdAt: new Date(),
          tokenVersion: 0,
        };
      }
      return null;
    });

    connectionProbe = vi.fn<SocketConnectionHandler>();
    connectionHandlers = [...socketConnectionHandlers, connectionProbe];

    httpServer = http.createServer();
    initSocketServer(httpServer, undefined, connectionHandlers);
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    const addr = httpServer.address();
    port = typeof addr === "object" && addr ? addr.port : 0;
  });

  afterEach(async () => {
    for (const client of clientSockets) {
      if (client.connected) {
        client.disconnect();
      }
    }
    clientSockets.length = 0;
    await closeSocketServer();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));
  });

  // =========================================================================
  // 1. getUserRoom helper
  // =========================================================================
  describe("getUserRoom helper", () => {
    it("returns canonical user room name format user:<userId>", () => {
      expect(getUserRoom("test-123")).toBe("user:test-123");
      expect(getUserRoom(USER_A_ID)).toBe(`user:${USER_A_ID}`);
      expect(getUserRoom(USER_B_ID)).toBe(`user:${USER_B_ID}`);
    });
  });

  // =========================================================================
  // 2. Personal Room Joining on Authentication
  // =========================================================================
  describe("Personal Room Joining on Authentication", () => {
    it("automatically joins personal room user:<authenticatedUserId> upon connection", async () => {
      const token = signAccessToken({ userId: USER_A_ID });
      const client = createClient(token);

      await connectClient(client);

      const io = getIO();
      const userARoom = getUserRoom(USER_A_ID);
      const roomSockets = await io.in(userARoom).fetchSockets();

      expect(roomSockets.length).toBe(1);
      expect(roomSockets[0].id).toBe(client.id);
      expect(roomSockets[0].rooms.has(userARoom)).toBe(true);
      expect(roomSockets[0].data.userId).toBe(USER_A_ID);
    });

    it("derives personal room strictly from authenticated socket identity, ignoring client-supplied userId", async () => {
      const token = signAccessToken({ userId: USER_A_ID });
      // Client maliciously supplies a spoofed userId in auth payload
      const client = createClient(token, { userId: USER_B_ID });

      await connectClient(client);

      const io = getIO();
      const userARoom = getUserRoom(USER_A_ID);
      const userBRoom = getUserRoom(USER_B_ID);

      const roomASockets = await io.in(userARoom).fetchSockets();
      const roomBSockets = await io.in(userBRoom).fetchSockets();

      // Verified socket MUST join user A's room and MUST NOT join user B's room
      expect(roomASockets.length).toBe(1);
      expect(roomASockets[0].id).toBe(client.id);
      expect(roomBSockets.length).toBe(0);
    });

    it("joins multiple connections for the same user into the same personal room", async () => {
      const token = signAccessToken({ userId: USER_A_ID });
      const clientTab1 = createClient(token);
      const clientTab2 = createClient(token);

      await Promise.all([connectClient(clientTab1), connectClient(clientTab2)]);

      const io = getIO();
      const userARoom = getUserRoom(USER_A_ID);
      const roomSockets = await io.in(userARoom).fetchSockets();

      expect(roomSockets.length).toBe(2);
      const socketIds = roomSockets.map((s) => s.id);
      expect(socketIds).toContain(clientTab1.id);
      expect(socketIds).toContain(clientTab2.id);
    });

    it("joins different users into separate, isolated personal rooms", async () => {
      const tokenA = signAccessToken({ userId: USER_A_ID });
      const tokenB = signAccessToken({ userId: USER_B_ID });

      const clientA = createClient(tokenA);
      const clientB = createClient(tokenB);

      await Promise.all([connectClient(clientA), connectClient(clientB)]);

      const io = getIO();
      const userARoom = getUserRoom(USER_A_ID);
      const userBRoom = getUserRoom(USER_B_ID);

      const roomASockets = await io.in(userARoom).fetchSockets();
      const roomBSockets = await io.in(userBRoom).fetchSockets();

      expect(roomASockets.length).toBe(1);
      expect(roomASockets[0].id).toBe(clientA.id);

      expect(roomBSockets.length).toBe(1);
      expect(roomBSockets[0].id).toBe(clientB.id);
    });

    it("does not allow unauthenticated connections to join personal rooms", async () => {
      const client = createClient(); // No auth token

      await expect(connectClient(client)).rejects.toThrow();

      const io = getIO();
      const userARoom = getUserRoom(USER_A_ID);
      const roomSockets = await io.in(userARoom).fetchSockets();
      expect(roomSockets.length).toBe(0);
    });
  });

  // =========================================================================
  // 3. Failure Handling & Disconnection Guards
  // =========================================================================
  describe("Failure Handling & Disconnection Guards", () => {
    it("disconnects the socket and runs no connection handler if userId is missing from socket.data", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      const io = getIO();

      // Intercept connection middleware to strip userId from socket.data
      io.use((socket, next) => {
        delete (socket.data as any).userId;
        next();
      });

      const token = signAccessToken({ userId: USER_A_ID });
      const client = createClient(token);

      // Connect should succeed at transport but immediately be disconnected by server
      const disconnectPromise = new Promise<string>((resolve) => {
        client.on("disconnect", (reason) => resolve(reason));
      });

      await connectClient(client);
      const disconnectReason = await disconnectPromise;

      expect(disconnectReason).toBeDefined();
      expect(client.connected).toBe(false);

      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({ socketId: expect.any(String) }),
        "Connected socket missing valid authenticated userId in socket.data. Disconnecting socket.",
      );

      // No connection handler (workspace chat included) ran for this socket
      expect(connectionProbe).not.toHaveBeenCalled();

      // Verify socket never joined personal room
      const userARoom = getUserRoom(USER_A_ID);
      const roomSockets = await io.in(userARoom).fetchSockets();
      expect(roomSockets.length).toBe(0);
    });

    it("disconnects the socket and runs no connection handler if userId is an empty string", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      const io = getIO();

      io.use((socket, next) => {
        socket.data.userId = "   "; // whitespace/empty
        next();
      });

      const token = signAccessToken({ userId: USER_A_ID });
      const client = createClient(token);

      const disconnectPromise = new Promise<string>((resolve) => {
        client.on("disconnect", (reason) => resolve(reason));
      });

      await connectClient(client);
      await disconnectPromise;

      expect(client.connected).toBe(false);
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({ socketId: expect.any(String) }),
        "Connected socket missing valid authenticated userId in socket.data. Disconnecting socket.",
      );
      expect(connectionProbe).not.toHaveBeenCalled();
    });

    it("disconnects the socket and runs no connection handler if socket.join throws", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});

      // Make socket.join throw specifically when joining the personal user room
      const originalJoin = ServerSocket.prototype.join;
      const joinSpy = vi
        .spyOn(ServerSocket.prototype, "join")
        .mockImplementation(async function (this: any, room: any) {
          if (typeof room === "string" && room.startsWith("user:")) {
            throw new Error("Adapter room failure");
          }
          return originalJoin.call(this, room);
        });

      const token = signAccessToken({ userId: USER_A_ID });
      const client = createClient(token);

      const disconnectPromise = new Promise<string>((resolve) => {
        client.on("disconnect", (reason) => resolve(reason));
      });

      await connectClient(client);
      await disconnectPromise;

      expect(client.connected).toBe(false);

      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: USER_A_ID,
          socketId: expect.any(String),
          err: expect.any(Error),
        }),
        "Failed to join personal user room. Disconnecting socket.",
      );

      expect(connectionProbe).not.toHaveBeenCalled();

      joinSpy.mockRestore();
    });
  });

  // =========================================================================
  // 3b. Connection handlers are injected, not imported (MAINT-04)
  // =========================================================================
  describe("Injected connection handlers (MAINT-04)", () => {
    it("runs every handler once for a valid connection, with the authenticated socket", async () => {
      const client = createClient(signAccessToken({ userId: USER_A_ID }));
      await connectClient(client);

      await vi.waitFor(() => expect(connectionProbe).toHaveBeenCalledTimes(1));
      const [serverSocket] = connectionProbe.mock.calls[0]!;
      expect(serverSocket.id).toBe(client.id);
      expect(serverSocket.data.userId).toBe(USER_A_ID);
      expect(serverSocket.rooms.has(getUserRoom(USER_A_ID))).toBe(true);
    });

    it("logs a handler that throws and still runs the handlers after it", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      const failure = new Error("handler setup failed");
      const failingHandler: SocketConnectionHandler = function failingHandler() {
        throw failure;
      };
      // Runs before the production handlers and the probe
      connectionHandlers.unshift(failingHandler);

      const client = createClient(signAccessToken({ userId: USER_A_ID }));
      await connectClient(client);

      await vi.waitFor(() => expect(connectionProbe).toHaveBeenCalledTimes(1));
      expect(client.connected).toBe(true);
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          err: failure,
          userId: USER_A_ID,
          handler: "failingHandler",
        }),
        "Socket connection handler failed",
      );
    });

    it("lib/socket.ts registers no handler by default", async () => {
      await closeSocketServer();
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));

      httpServer = http.createServer();
      initSocketServer(httpServer);
      await new Promise<void>((resolve) => httpServer.listen(0, resolve));
      const addr = httpServer.address();
      port = typeof addr === "object" && addr ? addr.port : 0;

      const client = createClient(signAccessToken({ userId: USER_A_ID }));
      await connectClient(client);

      // Still authenticated and in its personal room, but chat:join has no listener
      const [serverSocket] = await getIO().in(getUserRoom(USER_A_ID)).fetchSockets();
      expect(serverSocket).toBeDefined();
      expect(connectionProbe).not.toHaveBeenCalled();
      const local = getIO().sockets.sockets.get(serverSocket!.id);
      expect(local?.listeners("chat:join")).toHaveLength(0);
    });
  });

  // =========================================================================
  // 4. Existing Feature Compatibility
  // =========================================================================
  describe("Preservation of Existing Socket Features", () => {
    it("preserves workspace chat handler registration and allows chat:join from personal room", async () => {
      // RT-01: chat:join locks the membership inside a transaction; stub both (no database)
      vi.spyOn(membershipRepository, "lockMembershipForKeyShare").mockResolvedValue({
        id: "mem-1",
        role: WorkspaceRole.EDITOR,
      });
      const transactionSpy = vi
        .spyOn(prisma, "$transaction")
        .mockImplementation((async (callback: (tx: unknown) => unknown) => callback({})) as any);
      onTestFinished(() => transactionSpy.mockRestore());

      const token = signAccessToken({ userId: USER_A_ID });
      const client = createClient(token);
      await connectClient(client);

      // Verify client is in personal room
      const io = getIO();
      const userARoom = getUserRoom(USER_A_ID);
      const chatRoom = `workspace:${WORKSPACE_ID}:chat`;

      const initialUserSockets = await io.in(userARoom).fetchSockets();
      expect(initialUserSockets.length).toBe(1);

      // Verify chat:join works normally
      const joinResponse = await new Promise<any>((resolve) => {
        client.emit("chat:join", { workspaceId: WORKSPACE_ID }, resolve);
      });

      expect(joinResponse).toEqual({
        success: true,
        data: {
          room: chatRoom,
          workspaceId: WORKSPACE_ID,
          role: "EDITOR",
        },
      });

      // Socket should now be in both personal room and workspace chat room
      const serverSocket = (await io.in(userARoom).fetchSockets())[0];
      expect(serverSocket.rooms.has(userARoom)).toBe(true);
      expect(serverSocket.rooms.has(chatRoom)).toBe(true);
    });
  });
});

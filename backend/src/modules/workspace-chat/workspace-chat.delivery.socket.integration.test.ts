import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { io as ioClient, type Socket as ClientSocket } from "socket.io-client";
import { initSocketServer, closeSocketServer, getIO } from "../../lib/socket.js";
import { socketConnectionHandlers } from "../../socket-handlers.js";
import { getWorkspaceChatRoom } from "./workspace-chat.socket.js";
import { signAccessToken } from "../../lib/jwt.js";
import { WorkspaceChatService } from "./workspace-chat.service.js";
import { workspaceChatEmitter } from "./workspace-chat.emitter.js";
import type { WorkspaceChatRepository } from "./workspace-chat.repository.js";
import {
  DELETED_MESSAGE_PLACEHOLDER,
  type RawChatMessageWithRelations,
  type WorkspaceChatMessageDTO,
} from "./workspace-chat.dto.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import type { DocumentAccessService } from "../document-access/document-access.service.js";
import { userRepository } from "../user/user.repository.js";
import { prisma } from "../../lib/prisma.js";
import { WorkspaceRole } from "../../generated/prisma/client.js";
import type {
  ChatMessageCreatedPayload,
  ChatMessageDeletedPayload,
} from "./workspace-chat.emitter.js";

// RT-03: the REST response and the room broadcast intentionally both deliver a new message to
// the sender. This suite pins the backend half of that contract over a real in-memory
// Socket.IO server: every socket in the workspace chat room (all of the sender's tabs included)
// receives each event exactly once, with the same message ID the service returns.
//
// Not mocked: Socket.IO server and adapter, socket auth, chat:join/chat:leave handlers,
// WorkspaceChatService, WorkspaceChatEmitter. Mocked: persistence only (no database).
//
// "No event" assertions are deterministic, not timed: after the action, a barrier event is
// emitted to every socket; Socket.IO delivers packets on a connection in order, so once a
// socket has received the barrier it has received everything emitted to it before.

const fakeTx = { _isFakeTx: true };

vi.mock("../../lib/prisma.js", () => ({
  prisma: {
    $transaction: vi.fn(async (callback: any) => callback(fakeTx)),
  },
}));

vi.mock("../memberships/membership.repository.js", () => ({
  membershipRepository: {
    findMembership: vi.fn(),
    // RT-01: chat:join locks the membership row (FOR KEY SHARE) before joining
    lockMembershipForKeyShare: vi.fn(),
  },
}));

vi.mock("../user/user.repository.js", () => ({
  userRepository: {
    findById: vi.fn(),
  },
}));

const mockPrisma = vi.mocked(prisma);
const mockMemberRepo = vi.mocked(membershipRepository);
const mockUserRepo = vi.mocked(userRepository);

describe("Workspace chat delivery contract over Socket.IO (RT-03)", () => {
  const SENDER_ID = "00000000-0000-4000-8000-000000000001";
  const MEMBER_ID = "00000000-0000-4000-8000-000000000002";
  const OUTSIDER_ID = "00000000-0000-4000-8000-000000000003";

  const WORKSPACE_A_ID = "11111111-1111-4111-8111-111111111111";
  const WORKSPACE_B_ID = "22222222-2222-4222-8222-222222222222";
  const CHAT_A_ID = "33333333-3333-4333-8333-333333333333";
  const MESSAGE_ID = "44444444-4444-4444-8444-444444444444";

  const CREATED_AT = new Date("2026-11-11T10:00:00.000Z");
  const DELETED_AT = new Date("2026-11-11T10:05:00.000Z");

  let httpServer: http.Server;
  let port: number;
  let service: WorkspaceChatService;
  const clientSockets: ClientSocket[] = [];

  // In-memory membership table: `${workspaceId}:${userId}` -> role
  const memberships = new Map<string, WorkspaceRole>();

  // Persistence mock for the chat repository (only the methods sendMessage/deleteMessage use)
  const chatRepo = {
    getOrCreateChat: vi.fn(),
    createMessage: vi.fn(),
    findMessageById: vi.fn(),
    softDeleteMessage: vi.fn(),
  };

  function makeRawMessage(
    overrides: Partial<RawChatMessageWithRelations> = {},
  ): RawChatMessageWithRelations {
    return {
      id: MESSAGE_ID,
      chatId: CHAT_A_ID,
      senderId: SENDER_ID,
      content: "Hello team",
      documentId: null,
      replyToMessageId: null,
      deletedAt: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      sender: { id: SENDER_ID, name: "Sender" },
      document: null,
      replyToMessage: null,
      ...overrides,
    };
  }

  /** The DTO as a socket client receives it (Dates serialized to ISO strings). */
  function asReceived<T>(value: T): unknown {
    return JSON.parse(JSON.stringify(value));
  }

  function createClient(userId: string): ClientSocket {
    const socket = ioClient(`http://localhost:${port}`, {
      auth: { token: signAccessToken({ userId }) },
      transports: ["websocket"],
      autoConnect: false,
      reconnection: false,
    });
    clientSockets.push(socket);
    return socket;
  }

  function connectClient(client: ClientSocket): Promise<void> {
    return new Promise((resolve, reject) => {
      client.once("connect", () => resolve());
      client.once("connect_error", (err) => reject(err));
      client.connect();
    });
  }

  function emitWithAck(client: ClientSocket, event: string, workspaceId: string): Promise<any> {
    return new Promise((resolve, reject) => {
      client.emit(event, { workspaceId }, (response: any) => {
        if (response?.success) {
          resolve(response.data);
        } else {
          reject(new Error(response?.error?.message || `${event} failed`));
        }
      });
    });
  }

  const joinChatRoom = (client: ClientSocket, workspaceId: string) =>
    emitWithAck(client, "chat:join", workspaceId);
  const leaveChatRoom = (client: ClientSocket, workspaceId: string) =>
    emitWithAck(client, "chat:leave", workspaceId);

  /** Records every payload of `event` received by the client. */
  function collect<T>(client: ClientSocket, event: string): T[] {
    const received: T[] = [];
    client.on(event, (payload: T) => received.push(payload));
    return received;
  }

  let barrierSeq = 0;

  /**
   * Deterministic synchronization: emits a uniquely numbered barrier to every connected socket
   * and resolves once each listed client has received it. Packets on one connection arrive in
   * order, so every event emitted to these clients before the barrier has been delivered.
   */
  async function flushDeliveries(clients: ClientSocket[]): Promise<void> {
    const token = ++barrierSeq;
    const arrivals = clients.map(
      (client) =>
        new Promise<void>((resolve) => {
          const onBarrier = (received: number) => {
            if (received === token) {
              client.off("test:barrier", onBarrier);
              resolve();
            }
          };
          client.on("test:barrier", onBarrier);
        }),
    );
    getIO().emit("test:barrier", token);
    await Promise.all(arrivals);
  }

  /** Connects sender tab A, sender tab B, another member, and an outsider (workspace B). */
  async function arrangeRoom() {
    memberships.set(`${WORKSPACE_A_ID}:${SENDER_ID}`, WorkspaceRole.EDITOR);
    memberships.set(`${WORKSPACE_A_ID}:${MEMBER_ID}`, WorkspaceRole.VIEWER);
    memberships.set(`${WORKSPACE_B_ID}:${OUTSIDER_ID}`, WorkspaceRole.EDITOR);

    const senderTabA = createClient(SENDER_ID);
    const senderTabB = createClient(SENDER_ID);
    const member = createClient(MEMBER_ID);
    const outsider = createClient(OUTSIDER_ID);
    await Promise.all([senderTabA, senderTabB, member, outsider].map(connectClient));

    await Promise.all([
      joinChatRoom(senderTabA, WORKSPACE_A_ID),
      joinChatRoom(senderTabB, WORKSPACE_A_ID),
      joinChatRoom(member, WORKSPACE_A_ID),
      joinChatRoom(outsider, WORKSPACE_B_ID),
    ]);

    return { senderTabA, senderTabB, member, outsider };
  }

  beforeEach(async () => {
    vi.clearAllMocks();
    memberships.clear();

    mockPrisma.$transaction.mockImplementation(async (callback: any) => callback(fakeTx));

    mockMemberRepo.findMembership.mockImplementation(async (workspaceId: string, userId: string) => {
      const role = memberships.get(`${workspaceId}:${userId}`);
      return role
        ? ({
            id: `membership-${workspaceId}-${userId}`,
            workspaceId,
            userId,
            role,
            createdAt: CREATED_AT,
            updatedAt: CREATED_AT,
            user: { id: userId, email: `${userId}@example.com`, name: `User ${userId}` },
          } as any)
        : null;
    });
    mockMemberRepo.lockMembershipForKeyShare.mockImplementation(
      async (workspaceId: string, userId: string) => {
        const role = memberships.get(`${workspaceId}:${userId}`);
        return role ? { id: `membership-${workspaceId}-${userId}`, role } : null;
      },
    );

    mockUserRepo.findById.mockImplementation(async (id: string) => ({
      id,
      email: `${id}@example.com`,
      name: `User ${id}`,
      isEmailVerified: true,
      createdAt: new Date(),
      tokenVersion: 0,
    }) as any);

    chatRepo.getOrCreateChat.mockResolvedValue({
      id: CHAT_A_ID,
      workspaceId: WORKSPACE_A_ID,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
    });
    chatRepo.createMessage.mockResolvedValue(makeRawMessage());

    // Real service flow and the real WorkspaceChatEmitter; persistence is mocked
    service = new WorkspaceChatService(
      chatRepo as unknown as WorkspaceChatRepository,
      mockMemberRepo as any,
      {} as unknown as DocumentAccessService, // not reached: no documentId in these messages
      mockPrisma as any,
      workspaceChatEmitter,
    );

    httpServer = http.createServer();
    initSocketServer(httpServer, undefined, socketConnectionHandlers);
    await new Promise<void>((resolve) => httpServer.listen(0, resolve));
    port = (httpServer.address() as AddressInfo).port;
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

  // ===========================================================================
  // chat:message:created
  // ===========================================================================
  describe("chat:message:created", () => {
    it("delivers exactly one event to each sender tab and to the other member, none outside the workspace", async () => {
      const { senderTabA, senderTabB, member, outsider } = await arrangeRoom();
      const all = [senderTabA, senderTabB, member, outsider];
      const atTabA = collect<ChatMessageCreatedPayload>(senderTabA, "chat:message:created");
      const atTabB = collect<ChatMessageCreatedPayload>(senderTabB, "chat:message:created");
      const atMember = collect<ChatMessageCreatedPayload>(member, "chat:message:created");
      const atOutsider = collect<ChatMessageCreatedPayload>(outsider, "chat:message:created");

      const returned = await service.sendMessage(WORKSPACE_A_ID, SENDER_ID, {
        content: "Hello team",
      });
      await flushDeliveries(all);

      // Sender tab A (the originating tab) still receives the broadcast: no exclusion
      expect(atTabA).toHaveLength(1);
      // Sender tab B (another tab/device of the sender)
      expect(atTabB).toHaveLength(1);
      // Another workspace member
      expect(atMember).toHaveLength(1);
      // A socket in another workspace's chat room
      expect(atOutsider).toHaveLength(0);

      // Every event carries the same message ID the service returned (REST 201 data.id)
      expect(returned.id).toBe(MESSAGE_ID);
      for (const payload of [atTabA[0]!, atTabB[0]!, atMember[0]!]) {
        expect(payload.message.id).toBe(returned.id);
        // Existing payload contract: exactly { workspaceId, message }
        expect(Object.keys(payload).sort()).toEqual(["message", "workspaceId"]);
        expect(payload).toEqual(asReceived({ workspaceId: WORKSPACE_A_ID, message: returned }));
      }
    });

    it("joining the same room twice does not duplicate delivery", async () => {
      const { senderTabA, senderTabB, member, outsider } = await arrangeRoom();
      // Second (and third) join of an already-joined socket
      await joinChatRoom(senderTabA, WORKSPACE_A_ID);
      await joinChatRoom(member, WORKSPACE_A_ID);

      const chatSockets = await getIO().in(getWorkspaceChatRoom(WORKSPACE_A_ID)).fetchSockets();
      expect(chatSockets).toHaveLength(3);

      const all = [senderTabA, senderTabB, member, outsider];
      const atTabA = collect<ChatMessageCreatedPayload>(senderTabA, "chat:message:created");
      const atMember = collect<ChatMessageCreatedPayload>(member, "chat:message:created");

      await service.sendMessage(WORKSPACE_A_ID, SENDER_ID, { content: "Hello team" });
      await flushDeliveries(all);

      expect(atTabA).toHaveLength(1);
      expect(atMember).toHaveLength(1);
    });

    it("a socket that has left the room receives no subsequent message; the others still do", async () => {
      const { senderTabA, senderTabB, member, outsider } = await arrangeRoom();
      await leaveChatRoom(member, WORKSPACE_A_ID);

      const all = [senderTabA, senderTabB, member, outsider];
      const atTabA = collect<ChatMessageCreatedPayload>(senderTabA, "chat:message:created");
      const atTabB = collect<ChatMessageCreatedPayload>(senderTabB, "chat:message:created");
      const atMember = collect<ChatMessageCreatedPayload>(member, "chat:message:created");

      await service.sendMessage(WORKSPACE_A_ID, SENDER_ID, { content: "Hello team" });
      await flushDeliveries(all);

      expect(atMember).toHaveLength(0);
      expect(atTabA).toHaveLength(1);
      expect(atTabB).toHaveLength(1);
      // The member's connection itself is unaffected
      expect(member.connected).toBe(true);
    });

    it("emits nothing when persistence fails", async () => {
      const { senderTabA, senderTabB, member, outsider } = await arrangeRoom();
      const all = [senderTabA, senderTabB, member, outsider];
      const received = all.map((client) =>
        collect<ChatMessageCreatedPayload>(client, "chat:message:created"),
      );
      chatRepo.createMessage.mockRejectedValueOnce(new Error("insert failed"));

      await expect(
        service.sendMessage(WORKSPACE_A_ID, SENDER_ID, { content: "Hello team" }),
      ).rejects.toThrow("insert failed");
      await flushDeliveries(all);

      for (const events of received) {
        expect(events).toHaveLength(0);
      }
    });
  });

  // ===========================================================================
  // chat:message:deleted
  // ===========================================================================
  describe("chat:message:deleted", () => {
    function arrangeDeletion(status: "NEWLY_DELETED" | "ALREADY_DELETED") {
      chatRepo.findMessageById.mockResolvedValue(
        status === "NEWLY_DELETED"
          ? makeRawMessage()
          : makeRawMessage({ deletedAt: DELETED_AT, updatedAt: DELETED_AT }),
      );
      chatRepo.softDeleteMessage.mockResolvedValue({
        status,
        message: makeRawMessage({ deletedAt: DELETED_AT, updatedAt: DELETED_AT }),
      });
    }

    it("delivers exactly one deletion event to each room socket, none outside, with the existing payload", async () => {
      const { senderTabA, senderTabB, member, outsider } = await arrangeRoom();
      arrangeDeletion("NEWLY_DELETED");
      const all = [senderTabA, senderTabB, member, outsider];
      const atTabA = collect<ChatMessageDeletedPayload>(senderTabA, "chat:message:deleted");
      const atTabB = collect<ChatMessageDeletedPayload>(senderTabB, "chat:message:deleted");
      const atMember = collect<ChatMessageDeletedPayload>(member, "chat:message:deleted");
      const atOutsider = collect<ChatMessageDeletedPayload>(outsider, "chat:message:deleted");

      const returned: WorkspaceChatMessageDTO = await service.deleteMessage(
        WORKSPACE_A_ID,
        MESSAGE_ID,
        SENDER_ID,
      );
      await flushDeliveries(all);

      expect(atTabA).toHaveLength(1);
      expect(atTabB).toHaveLength(1);
      expect(atMember).toHaveLength(1);
      expect(atOutsider).toHaveLength(0);

      for (const payload of [atTabA[0]!, atTabB[0]!, atMember[0]!]) {
        // Existing payload contract: exactly { workspaceId, chatId, messageId, message }
        expect(Object.keys(payload).sort()).toEqual(["chatId", "message", "messageId", "workspaceId"]);
        expect(payload).toEqual(
          asReceived({
            workspaceId: WORKSPACE_A_ID,
            chatId: CHAT_A_ID,
            messageId: MESSAGE_ID,
            message: returned,
          }),
        );
        expect(payload.message.id).toBe(returned.id);
        expect(payload.message.isDeleted).toBe(true);
        expect(payload.message.content).toBe(DELETED_MESSAGE_PLACEHOLDER);
      }
    });

    it("deleting an already-deleted message emits no further event", async () => {
      const { senderTabA, senderTabB, member, outsider } = await arrangeRoom();
      arrangeDeletion("ALREADY_DELETED");
      const all = [senderTabA, senderTabB, member, outsider];
      const received = all.map((client) =>
        collect<ChatMessageDeletedPayload>(client, "chat:message:deleted"),
      );

      const returned = await service.deleteMessage(WORKSPACE_A_ID, MESSAGE_ID, SENDER_ID);
      await flushDeliveries(all);

      // The REST response still describes the (already) deleted message
      expect(returned.id).toBe(MESSAGE_ID);
      expect(returned.isDeleted).toBe(true);
      for (const events of received) {
        expect(events).toHaveLength(0);
      }
    });
  });
});

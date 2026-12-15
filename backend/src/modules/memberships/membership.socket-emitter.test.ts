import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  MembershipSocketEmitter,
  type WorkspaceMembershipRevokedPayload,
} from "./membership.socket-emitter.js";
import { getIO } from "../../lib/socket.js";
import { logger } from "../../lib/logger.js";

// Mock the central Socket.IO accessor
vi.mock("../../lib/socket.js", () => ({
  getIO: vi.fn(),
  getUserRoom: (userId: string) => `user:${userId}`,
}));

vi.mock("../workspace-chat/workspace-chat.socket.js", () => ({
  getWorkspaceChatRoom: (workspaceId: string) => `workspace:${workspaceId}:chat`,
}));

describe("MembershipSocketEmitter — Step 4.6.4", () => {
  const USER_ID = "00000000-0000-4000-8000-000000000001";
  const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
  const USER_ROOM = `user:${USER_ID}`;
  const WORKSPACE_CHAT_ROOM = `workspace:${WORKSPACE_ID}:chat`;

  let emitter: MembershipSocketEmitter;
  let mockSocketsLeave: ReturnType<typeof vi.fn>;
  let mockIn: ReturnType<typeof vi.fn>;
  let mockEmit: ReturnType<typeof vi.fn>;
  let mockTo: ReturnType<typeof vi.fn>;
  let mockDisconnectSockets: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();

    mockSocketsLeave = vi.fn().mockResolvedValue(undefined);
    mockIn = vi.fn().mockReturnValue({ socketsLeave: mockSocketsLeave });
    mockEmit = vi.fn().mockReturnValue(true);
    mockTo = vi.fn().mockReturnValue({ emit: mockEmit });
    mockDisconnectSockets = vi.fn();

    vi.mocked(getIO).mockReturnValue({
      in: mockIn,
      to: mockTo,
      disconnectSockets: mockDisconnectSockets,
    } as any);

    emitter = new MembershipSocketEmitter();
  });

  // ===========================================================================
  // 1. Workspace Chat Room Eviction
  // ===========================================================================
  describe("Operation A — Room Eviction", () => {
    it("evicts user sockets from the correct workspace chat room", async () => {
      await emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "REMOVED");

      expect(getIO).toHaveBeenCalled();
      expect(mockIn).toHaveBeenCalledTimes(1);
      expect(mockIn).toHaveBeenCalledWith(USER_ROOM);

      expect(mockSocketsLeave).toHaveBeenCalledTimes(1);
      expect(mockSocketsLeave).toHaveBeenCalledWith(WORKSPACE_CHAT_ROOM);
    });

    it("only targets the specified workspace chat room and does not target other rooms", async () => {
      const OTHER_WORKSPACE_ID = "99999999-9999-4999-8999-999999999999";
      await emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "REMOVED");

      expect(mockSocketsLeave).toHaveBeenCalledWith(WORKSPACE_CHAT_ROOM);
      expect(mockSocketsLeave).not.toHaveBeenCalledWith(
        `workspace:${OTHER_WORKSPACE_ID}:chat`,
      );
      expect(mockSocketsLeave).not.toHaveBeenCalledWith(USER_ROOM);
      expect(mockSocketsLeave).toHaveBeenCalledTimes(1);
    });

    it("does not disconnect user sockets completely", async () => {
      await emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "REMOVED");

      expect(mockDisconnectSockets).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // 2. Notification Event & Payload
  // ===========================================================================
  describe("Operation B — Notification", () => {
    it("emits workspace:membership:revoked to the user's personal room with correct payload for REMOVED", async () => {
      await emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "REMOVED");

      expect(mockTo).toHaveBeenCalledTimes(1);
      expect(mockTo).toHaveBeenCalledWith(USER_ROOM);

      expect(mockEmit).toHaveBeenCalledTimes(1);
      const expectedPayload: WorkspaceMembershipRevokedPayload = {
        workspaceId: WORKSPACE_ID,
        reason: "REMOVED",
      };
      expect(mockEmit).toHaveBeenCalledWith(
        "workspace:membership:revoked",
        expectedPayload,
      );
    });

    it("emits workspace:membership:revoked to the user's personal room with correct payload for LEFT", async () => {
      await emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "LEFT");

      expect(mockTo).toHaveBeenCalledTimes(1);
      expect(mockTo).toHaveBeenCalledWith(USER_ROOM);

      expect(mockEmit).toHaveBeenCalledTimes(1);
      const expectedPayload: WorkspaceMembershipRevokedPayload = {
        workspaceId: WORKSPACE_ID,
        reason: "LEFT",
      };
      expect(mockEmit).toHaveBeenCalledWith(
        "workspace:membership:revoked",
        expectedPayload,
      );
    });

    // RT-02: workspace deletion reuses the same event, payload shape and eviction
    it("WORKSPACE_DELETED evicts from the chat room, then emits the same event and payload shape", async () => {
      await emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "WORKSPACE_DELETED");

      expect(mockIn).toHaveBeenCalledWith(USER_ROOM);
      expect(mockSocketsLeave).toHaveBeenCalledTimes(1);
      expect(mockSocketsLeave).toHaveBeenCalledWith(WORKSPACE_CHAT_ROOM);
      expect(mockSocketsLeave.mock.invocationCallOrder[0]!).toBeLessThan(
        mockEmit.mock.invocationCallOrder[0]!,
      );

      expect(mockTo).toHaveBeenCalledTimes(1);
      expect(mockTo).toHaveBeenCalledWith(USER_ROOM);
      expect(mockEmit).toHaveBeenCalledTimes(1);
      const expectedPayload: WorkspaceMembershipRevokedPayload = {
        workspaceId: WORKSPACE_ID,
        reason: "WORKSPACE_DELETED",
      };
      expect(mockEmit).toHaveBeenCalledWith(
        "workspace:membership:revoked",
        expectedPayload,
      );
      // Exactly { workspaceId, reason }: no new payload fields
      expect(Object.keys(mockEmit.mock.calls[0]![1]).sort()).toEqual(["reason", "workspaceId"]);
      expect(mockDisconnectSockets).not.toHaveBeenCalled();
    });
  });

  // ===========================================================================
  // 3. Failure Handling & Independence
  // ===========================================================================
  describe("Failure Handling & Independence", () => {
    it("attempts notification even when room eviction throws synchronously", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockSocketsLeave.mockImplementation(() => {
        throw new Error("Synchronous adapter eviction failure");
      });

      await expect(
        emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "REMOVED"),
      ).resolves.toBeUndefined();

      // Operation A failed and was logged
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: USER_ID,
          workspaceId: WORKSPACE_ID,
          reason: "REMOVED",
          userRoom: USER_ROOM,
          workspaceChatRoom: WORKSPACE_CHAT_ROOM,
        }),
        "Failed to evict user sockets from workspace chat room",
      );

      // Operation B was still attempted and succeeded
      expect(mockTo).toHaveBeenCalledWith(USER_ROOM);
      expect(mockEmit).toHaveBeenCalledWith("workspace:membership:revoked", {
        workspaceId: WORKSPACE_ID,
        reason: "REMOVED",
      });
    });

    it("attempts notification even when room eviction rejects asynchronously", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockSocketsLeave.mockRejectedValue(
        new Error("Asynchronous cluster adapter eviction rejection"),
      );

      await expect(
        emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "LEFT"),
      ).resolves.toBeUndefined();

      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: USER_ID,
          workspaceId: WORKSPACE_ID,
          reason: "LEFT",
        }),
        "Failed to evict user sockets from workspace chat room",
      );

      expect(mockTo).toHaveBeenCalledWith(USER_ROOM);
      expect(mockEmit).toHaveBeenCalledWith("workspace:membership:revoked", {
        workspaceId: WORKSPACE_ID,
        reason: "LEFT",
      });
    });

    it("attempts eviction even when notification throws synchronously", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockEmit.mockImplementation(() => {
        throw new Error("Synchronous emit buffer failure");
      });

      await expect(
        emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "REMOVED"),
      ).resolves.toBeUndefined();

      // Operation A was attempted and succeeded
      expect(mockIn).toHaveBeenCalledWith(USER_ROOM);
      expect(mockSocketsLeave).toHaveBeenCalledWith(WORKSPACE_CHAT_ROOM);

      // Operation B failed and was logged
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: USER_ID,
          workspaceId: WORKSPACE_ID,
          reason: "REMOVED",
          userRoom: USER_ROOM,
        }),
        "Failed to emit workspace:membership:revoked event",
      );
    });

    it("attempts eviction even when notification rejects asynchronously", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockEmit.mockRejectedValue(new Error("Asynchronous socket emit rejection"));

      await expect(
        emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "LEFT"),
      ).resolves.toBeUndefined();

      expect(mockIn).toHaveBeenCalledWith(USER_ROOM);
      expect(mockSocketsLeave).toHaveBeenCalledWith(WORKSPACE_CHAT_ROOM);

      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: USER_ID,
          workspaceId: WORKSPACE_ID,
          reason: "LEFT",
        }),
        "Failed to emit workspace:membership:revoked event",
      );
    });

    it("does not reject when both eviction and notification fail", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockSocketsLeave.mockRejectedValue(new Error("Eviction rejected"));
      mockEmit.mockImplementation(() => {
        throw new Error("Emit threw");
      });

      await expect(
        emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "REMOVED"),
      ).resolves.toBeUndefined();

      expect(loggerErrorSpy).toHaveBeenCalledTimes(2);
      expect(loggerErrorSpy).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          userId: USER_ID,
          workspaceId: WORKSPACE_ID,
          reason: "REMOVED",
        }),
        "Failed to evict user sockets from workspace chat room",
      );
      expect(loggerErrorSpy).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          userId: USER_ID,
          workspaceId: WORKSPACE_ID,
          reason: "REMOVED",
        }),
        "Failed to emit workspace:membership:revoked event",
      );
    });

    it("does not reject when getIO() throws uninitialized error", async () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      vi.mocked(getIO).mockImplementation(() => {
        throw new Error(
          "Socket.IO has not been initialized. Call initSocketServer() first.",
        );
      });

      await expect(
        emitter.emitMembershipRevoked(USER_ID, WORKSPACE_ID, "REMOVED"),
      ).resolves.toBeUndefined();

      expect(loggerErrorSpy).toHaveBeenCalledTimes(2);
      expect(loggerErrorSpy).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          userId: USER_ID,
          workspaceId: WORKSPACE_ID,
        }),
        "Failed to evict user sockets from workspace chat room",
      );
      expect(loggerErrorSpy).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          userId: USER_ID,
          workspaceId: WORKSPACE_ID,
        }),
        "Failed to emit workspace:membership:revoked event",
      );

      // Asserts neither socketsLeave nor emit was invoked
      expect(mockSocketsLeave).not.toHaveBeenCalled();
      expect(mockEmit).not.toHaveBeenCalled();
    });
  });
});


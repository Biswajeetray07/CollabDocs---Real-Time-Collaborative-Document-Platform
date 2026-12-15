import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  WorkspaceChatEmitter,
  type ChatMessageCreatedPayload,
  type ChatMessageDeletedPayload,
} from "./workspace-chat.emitter.js";
import { getIO } from "../../lib/socket.js";
import { logger } from "../../lib/logger.js";
import type { WorkspaceChatMessageDTO } from "./workspace-chat.dto.js";

// Mock the central Socket.IO accessor
vi.mock("../../lib/socket.js", () => ({
  getIO: vi.fn(),
}));

describe("WorkspaceChatEmitter — Step 4.5", () => {
  const WORKSPACE_ID = "11111111-1111-4111-8111-111111111111";
  const CHAT_ID = "22222222-2222-4222-8222-222222222222";
  const MESSAGE_ID = "33333333-3333-4333-8333-333333333333";
  const CANONICAL_ROOM = `workspace:${WORKSPACE_ID}:chat`;

  let emitter: WorkspaceChatEmitter;
  let mockEmit: ReturnType<typeof vi.fn>;
  let mockTo: ReturnType<typeof vi.fn>;

  const mockActiveMessageDTO: WorkspaceChatMessageDTO = {
    id: MESSAGE_ID,
    chatId: CHAT_ID,
    sender: {
      id: "user-1",
      name: "Alice",
    },
    content: "Hello everyone!",
    isDeleted: false,
    deletedAt: null,
    document: null,
    replyTo: null,
    createdAt: new Date("2026-11-03T18:00:00.000Z"),
    updatedAt: new Date("2026-11-03T18:00:00.000Z"),
  };

  const mockMaskedDeletedDTO: WorkspaceChatMessageDTO = {
    id: MESSAGE_ID,
    chatId: CHAT_ID,
    sender: {
      id: "user-1",
      name: "Alice",
    },
    content: "[This message was deleted]",
    isDeleted: true,
    deletedAt: new Date("2026-11-03T18:05:00.000Z"),
    document: null,
    replyTo: null,
    createdAt: new Date("2026-11-03T18:00:00.000Z"),
    updatedAt: new Date("2026-11-03T18:05:00.000Z"),
  };

  beforeEach(() => {
    vi.clearAllMocks();

    mockEmit = vi.fn();
    mockTo = vi.fn().mockReturnValue({ emit: mockEmit });

    vi.mocked(getIO).mockReturnValue({
      to: mockTo,
    } as any);

    emitter = new WorkspaceChatEmitter();
  });

  // ===========================================================================
  // 1. Message Created Broadcast
  // ===========================================================================
  describe("emitMessageCreated", () => {
    it("emits chat:message:created to the canonical room with the correct payload", () => {
      emitter.emitMessageCreated(WORKSPACE_ID, mockActiveMessageDTO);

      expect(getIO).toHaveBeenCalledTimes(1);
      expect(mockTo).toHaveBeenCalledTimes(1);
      expect(mockTo).toHaveBeenCalledWith(CANONICAL_ROOM);

      expect(mockEmit).toHaveBeenCalledTimes(1);
      const expectedPayload: ChatMessageCreatedPayload = {
        workspaceId: WORKSPACE_ID,
        message: mockActiveMessageDTO,
      };
      expect(mockEmit).toHaveBeenCalledWith(
        "chat:message:created",
        expectedPayload,
      );
    });
  });

  // ===========================================================================
  // 2. Message Deleted Broadcast
  // ===========================================================================
  describe("emitMessageDeleted", () => {
    it("emits chat:message:deleted to the canonical room with workspaceId, chatId, messageId, and masked DTO", () => {
      emitter.emitMessageDeleted(
        WORKSPACE_ID,
        CHAT_ID,
        MESSAGE_ID,
        mockMaskedDeletedDTO,
      );

      expect(getIO).toHaveBeenCalledTimes(1);
      expect(mockTo).toHaveBeenCalledTimes(1);
      expect(mockTo).toHaveBeenCalledWith(CANONICAL_ROOM);

      expect(mockEmit).toHaveBeenCalledTimes(1);
      const expectedPayload: ChatMessageDeletedPayload = {
        workspaceId: WORKSPACE_ID,
        chatId: CHAT_ID,
        messageId: MESSAGE_ID,
        message: mockMaskedDeletedDTO,
      };
      expect(mockEmit).toHaveBeenCalledWith(
        "chat:message:deleted",
        expectedPayload,
      );

      // Verify content is masked and not leaking raw data
      expect(expectedPayload.message.content).toBe("[This message was deleted]");
      expect(expectedPayload.message.isDeleted).toBe(true);
    });
  });

  // ===========================================================================
  // RT-03: delivery contract — whole room, sender included, no socket exclusion
  // ===========================================================================
  describe("RT-03 delivery contract", () => {
    let mockExcept: ReturnType<typeof vi.fn>;
    let mockIoExcept: ReturnType<typeof vi.fn>;

    beforeEach(() => {
      // Expose the exclusion API on both the server and the room operator so any use is observed
      mockExcept = vi.fn();
      mockIoExcept = vi.fn();
      mockTo = vi.fn().mockReturnValue({ emit: mockEmit, except: mockExcept });
      vi.mocked(getIO).mockReturnValue({ to: mockTo, except: mockIoExcept } as any);
    });

    it("emitMessageCreated targets only the complete workspace chat room, with no socket exclusion", () => {
      emitter.emitMessageCreated(WORKSPACE_ID, mockActiveMessageDTO);

      expect(mockTo).toHaveBeenCalledTimes(1);
      // Exactly one target: the canonical room (no extra rooms or socket IDs)
      expect(mockTo.mock.calls[0]).toEqual([CANONICAL_ROOM]);
      expect(mockExcept).not.toHaveBeenCalled();
      expect(mockIoExcept).not.toHaveBeenCalled();
    });

    it("emitMessageCreated emits exactly chat:message:created with payload { workspaceId, message } only", () => {
      emitter.emitMessageCreated(WORKSPACE_ID, mockActiveMessageDTO);

      expect(mockEmit).toHaveBeenCalledTimes(1);
      const [eventName, payload, ...rest] = mockEmit.mock.calls[0]!;
      expect(eventName).toBe("chat:message:created");
      expect(rest).toEqual([]);
      expect(Object.keys(payload).sort()).toEqual(["message", "workspaceId"]);
      expect(payload.workspaceId).toBe(WORKSPACE_ID);
      // Same DTO object (same message.id) the service returns over REST
      expect(payload.message).toBe(mockActiveMessageDTO);
      expect(payload.message.id).toBe(MESSAGE_ID);
    });

    it("emitMessageDeleted targets only the complete workspace chat room, with no socket exclusion", () => {
      emitter.emitMessageDeleted(WORKSPACE_ID, CHAT_ID, MESSAGE_ID, mockMaskedDeletedDTO);

      expect(mockTo).toHaveBeenCalledTimes(1);
      expect(mockTo.mock.calls[0]).toEqual([CANONICAL_ROOM]);
      expect(mockExcept).not.toHaveBeenCalled();
      expect(mockIoExcept).not.toHaveBeenCalled();
    });

    it("emitMessageDeleted keeps chat:message:deleted with payload { workspaceId, chatId, messageId, message } only", () => {
      emitter.emitMessageDeleted(WORKSPACE_ID, CHAT_ID, MESSAGE_ID, mockMaskedDeletedDTO);

      expect(mockEmit).toHaveBeenCalledTimes(1);
      const [eventName, payload, ...rest] = mockEmit.mock.calls[0]!;
      expect(eventName).toBe("chat:message:deleted");
      expect(rest).toEqual([]);
      expect(Object.keys(payload).sort()).toEqual(["chatId", "message", "messageId", "workspaceId"]);
      expect(payload).toEqual({
        workspaceId: WORKSPACE_ID,
        chatId: CHAT_ID,
        messageId: MESSAGE_ID,
        message: mockMaskedDeletedDTO,
      });
      expect(payload.message.id).toBe(payload.messageId);
    });
  });

  // ===========================================================================
  // 3. Failure Handling & Decoupling
  // ===========================================================================
  describe("Failure Handling", () => {
    it("logs error and does not throw when getIO() throws an uninitialized error", () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      vi.mocked(getIO).mockImplementation(() => {
        throw new Error(
          "Socket.IO has not been initialized. Call initSocketServer() first.",
        );
      });

      expect(() => {
        emitter.emitMessageCreated(WORKSPACE_ID, mockActiveMessageDTO);
      }).not.toThrow();

      expect(loggerErrorSpy).toHaveBeenCalledTimes(1);
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          messageId: MESSAGE_ID,
        }),
        "Failed to broadcast chat:message:created event",
      );

      expect(() => {
        emitter.emitMessageDeleted(
          WORKSPACE_ID,
          CHAT_ID,
          MESSAGE_ID,
          mockMaskedDeletedDTO,
        );
      }).not.toThrow();

      expect(loggerErrorSpy).toHaveBeenCalledTimes(2);
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          chatId: CHAT_ID,
          messageId: MESSAGE_ID,
        }),
        "Failed to broadcast chat:message:deleted event",
      );

      // Explicitly verify neither mockTo nor mockEmit is called after initialization fails
      expect(mockTo).not.toHaveBeenCalled();
      expect(mockEmit).not.toHaveBeenCalled();
    });

    it("logs error and does not throw when io.to().emit() throws synchronously", () => {
      const loggerErrorSpy = vi.spyOn(logger, "error").mockImplementation(() => {});
      mockEmit.mockImplementation(() => {
        throw new Error("Socket buffer failure");
      });

      expect(() => {
        emitter.emitMessageCreated(WORKSPACE_ID, mockActiveMessageDTO);
      }).not.toThrow();

      expect(loggerErrorSpy).toHaveBeenCalledTimes(1);
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          messageId: MESSAGE_ID,
        }),
        "Failed to broadcast chat:message:created event",
      );

      expect(() => {
        emitter.emitMessageDeleted(
          WORKSPACE_ID,
          CHAT_ID,
          MESSAGE_ID,
          mockMaskedDeletedDTO,
        );
      }).not.toThrow();

      expect(loggerErrorSpy).toHaveBeenCalledTimes(2);
      expect(loggerErrorSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          chatId: CHAT_ID,
          messageId: MESSAGE_ID,
        }),
        "Failed to broadcast chat:message:deleted event",
      );
    });
  });
});


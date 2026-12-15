import { getIO } from "../../lib/socket.js";
import { getWorkspaceChatRoom } from "./workspace-chat.socket.js";
import { logger } from "../../lib/logger.js";
import type { WorkspaceChatMessageDTO } from "./workspace-chat.dto.js";

// ─── Event Payloads ──────────────────────────────────────────────────────────

export interface ChatMessageCreatedPayload {
  workspaceId: string;
  message: WorkspaceChatMessageDTO;
}

export interface ChatMessageDeletedPayload {
  workspaceId: string;
  chatId: string;
  messageId: string;
  message: WorkspaceChatMessageDTO;
}

// ─── Emitter Interface ───────────────────────────────────────────────────────

export interface WorkspaceChatEmitterInterface {
  emitMessageCreated(workspaceId: string, message: WorkspaceChatMessageDTO): void;
  emitMessageDeleted(
    workspaceId: string,
    chatId: string,
    messageId: string,
    message: WorkspaceChatMessageDTO,
  ): void;
}

// ─── Emitter Implementation ──────────────────────────────────────────────────

/**
 * Dedicated emitter for workspace chat real-time events.
 * Scoped strictly to Socket.IO room broadcast delivery without business logic or database access.
 *
 * Delivery contract (RT-03) — intentional, do not "fix" by excluding sockets:
 * - `chat:message:created` is broadcast to the ENTIRE workspace chat room, including every
 *   socket of the sender (the originating tab, other tabs and other devices). No socket is
 *   excluded.
 * - The sender's originating tab therefore receives the message twice: in the REST 201 response
 *   (`{ success: true, data: message }`) and in this event (`{ workspaceId, message }`). Both
 *   carry the same `message.id`, and the event may arrive before the HTTP response.
 * - Clients must store messages keyed by `message.id` and insert-or-replace from both delivery
 *   paths. Reconnect and REST re-fetch (history pagination) follow the same ID-based rule.
 * - `chat:message:deleted` must be applied idempotently by `messageId`; the REST DELETE response
 *   and this event describe the same deletion.
 */
export class WorkspaceChatEmitter implements WorkspaceChatEmitterInterface {
  /**
   * Broadcasts a chat:message:created event to the canonical workspace room, sender's sockets
   * included (see the delivery contract above: clients deduplicate by `message.id`).
   */
  emitMessageCreated(workspaceId: string, message: WorkspaceChatMessageDTO): void {
    try {
      const io = getIO();
      const room = getWorkspaceChatRoom(workspaceId);
      const payload: ChatMessageCreatedPayload = {
        workspaceId,
        message,
      };

      io.to(room).emit("chat:message:created", payload);
    } catch (err) {
      logger.error(
        { err, workspaceId, messageId: message?.id },
        "Failed to broadcast chat:message:created event",
      );
    }
  }

  /**
   * Broadcasts a chat:message:deleted event to the canonical workspace room, sender's sockets
   * included. Expects the message DTO to already have its content masked. Clients apply it
   * idempotently by `messageId`.
   */
  emitMessageDeleted(
    workspaceId: string,
    chatId: string,
    messageId: string,
    message: WorkspaceChatMessageDTO,
  ): void {
    try {
      const io = getIO();
      const room = getWorkspaceChatRoom(workspaceId);
      const payload: ChatMessageDeletedPayload = {
        workspaceId,
        chatId,
        messageId,
        message,
      };

      io.to(room).emit("chat:message:deleted", payload);
    } catch (err) {
      logger.error(
        { err, workspaceId, chatId, messageId },
        "Failed to broadcast chat:message:deleted event",
      );
    }
  }
}

export const workspaceChatEmitter: WorkspaceChatEmitterInterface =
  new WorkspaceChatEmitter();


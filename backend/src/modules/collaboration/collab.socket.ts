import type { Socket } from "socket.io";
import { logger } from "../../lib/logger.js";
import { measure } from "../../lib/request-timing.js";
import { recentDocumentService } from "../recent-documents/recent-document.service.js";
import { safeAck, type SocketResponse } from "../workspace-chat/workspace-chat.socket.js";
import {
  awarenessUpdatePayloadSchema,
  docJoinPayloadSchema,
  docLeavePayloadSchema,
  docUpdatePayloadSchema,
} from "./collab.validator.js";
import type {
  CollaborationClient,
  CollaborationSessionManager,
  DocJoinResult,
} from "./collab.session-manager.js";

export type CollaborationErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "NOT_FOUND"
  | "NOT_JOINED"
  | "FORBIDDEN"
  | "LIMIT_EXCEEDED"
  | "SEED_PENDING"
  | "DOCUMENT_TOO_LARGE"
  | "INVALID_UPDATE"
  | "UNAVAILABLE"
  | "INTERNAL_ERROR";

type CollabResponse<T> = SocketResponse<T, CollaborationErrorCode>;

function reply<T>(ack: unknown, response: CollabResponse<T>): void {
  safeAck<T, CollaborationErrorCode>(ack, response);
}

function fail(
  ack: unknown,
  code: CollaborationErrorCode,
  message: string,
  details?: unknown,
): void {
  reply(ack, {
    success: false,
    error: details === undefined ? { code, message } : { code, message, details },
  });
}

/** Adapts a Socket.IO socket to the session manager's client interface. */
function toCollaborationClient(socket: Socket, userId: string): CollaborationClient {
  return {
    id: socket.id,
    userId,
    // Read on each use: set by socket auth from the database (never from a payload) and
    // refreshed when the user renames themselves (user.socket-sync.ts)
    get displayName() {
      const name = socket.data?.user?.name;
      return typeof name === "string" ? name : "";
    },
    isConnected: () => socket.connected,
    send: (event, payload) => {
      socket.emit(event, payload);
    },
  };
}

/**
 * Real-time collaborative editing over Socket.IO (Yjs).
 *
 * Client → server (all acknowledged with { success, data | error }):
 * - doc:join   { documentId, stateVector? }  → DocJoinResult
 * - doc:update { documentId, update }        → { documentId }   (binary Yjs update)
 * - doc:leave  { documentId }                → { documentId }
 * - awareness:update { documentId, update }  → { documentId }   (presence; viewers too)
 * Server → client: doc:update, doc:access, doc:closed, doc:seed, awareness:update
 * (see collab.session-manager.ts).
 *
 * Client protocol: join (send Y.encodeStateVector(localDoc) when reconnecting), apply
 * `data.update`, then send Y.encodeStateAsUpdate(localDoc, data.stateVector) as doc:update if
 * it holds local changes. After that, forward every local Yjs update and apply every
 * doc:update received. On doc:closed with RESET, discard the local document and join again.
 */
export function registerCollaborationSocketHandlers(
  socket: Socket,
  sessions: CollaborationSessionManager,
): void {
  const userId = socket.data?.userId;
  if (typeof userId !== "string" || userId.length === 0) {
    // lib/socket.ts disconnects such sockets before handlers run; never register for them
    return;
  }
  const client = toCollaborationClient(socket, userId);

  // ─── doc:join ──────────────────────────────────────────────────────────
  socket.on("doc:join", async (payload: unknown, ack?: unknown) => {
    const parsed = docJoinPayloadSchema.safeParse(payload);
    if (!parsed.success) {
      fail(ack, "VALIDATION_ERROR", "Invalid payload", parsed.error.format());
      return;
    }
    const { documentId, stateVector } = parsed.data;

    try {
      const outcome = await measure(async (report) => {
        const result = await sessions.join(client, documentId, stateVector);
        report(`doc:join ${result.status}`);
        return result;
      });
      switch (outcome.status) {
        case "JOINED":
          logger.info(
            { userId, documentId, socketId: socket.id, canEdit: outcome.data.canEdit },
            "User joined collaborative document",
          );
          // Recent documents (best-effort, not awaited)
          void recentDocumentService.recordOpen(userId, documentId);
          reply<DocJoinResult>(ack, { success: true, data: outcome.data });
          return;
        case "NOT_FOUND":
          // Anti-enumeration: missing document and no access look the same
          fail(ack, "NOT_FOUND", "Document not found");
          return;
        case "LIMIT_EXCEEDED":
          fail(ack, "LIMIT_EXCEEDED", "Too many documents open on this connection");
          return;
        case "INVALID_STATE_VECTOR":
          fail(ack, "VALIDATION_ERROR", "Invalid state vector");
          return;
        case "UNAVAILABLE":
          fail(ack, "UNAVAILABLE", "Live editing is temporarily unavailable");
          return;
        case "DISCONNECTED":
          fail(ack, "INTERNAL_ERROR", "Socket disconnected before the join completed");
          return;
      }
    } catch (err) {
      logger.error(
        { err, userId, documentId, socketId: socket.id },
        "Unexpected error in doc:join handler",
      );
      fail(ack, "INTERNAL_ERROR", "Failed to join document");
    }
  });

  // ─── doc:update ────────────────────────────────────────────────────────
  socket.on("doc:update", (payload: unknown, ack?: unknown) => {
    const parsed = docUpdatePayloadSchema.safeParse(payload);
    if (!parsed.success) {
      fail(ack, "VALIDATION_ERROR", "Invalid payload", parsed.error.format());
      return;
    }
    const { documentId, update } = parsed.data;

    try {
      const outcome = sessions.applyUpdate(client, documentId, update);
      switch (outcome.status) {
        case "APPLIED":
          reply(ack, { success: true, data: { documentId } });
          return;
        case "NOT_JOINED":
          fail(ack, "NOT_JOINED", "Join the document before sending updates");
          return;
        case "FORBIDDEN":
          fail(ack, "FORBIDDEN", "You do not have permission to edit this document");
          return;
        case "SEED_PENDING":
          fail(ack, "SEED_PENDING", "The document is still being prepared. Try again shortly.");
          return;
        case "DOCUMENT_TOO_LARGE":
          fail(ack, "DOCUMENT_TOO_LARGE", "The document has reached its maximum size");
          return;
        case "INVALID_UPDATE":
          fail(ack, "INVALID_UPDATE", "Invalid update");
          return;
        case "UNAVAILABLE":
          fail(ack, "UNAVAILABLE", "Live editing is temporarily unavailable");
          return;
      }
    } catch (err) {
      logger.error(
        { err, userId, documentId, socketId: socket.id },
        "Unexpected error in doc:update handler",
      );
      fail(ack, "INTERNAL_ERROR", "Failed to apply update");
    }
  });

  // ─── awareness:update ──────────────────────────────────────────────────
  socket.on("awareness:update", (payload: unknown, ack?: unknown) => {
    const parsed = awarenessUpdatePayloadSchema.safeParse(payload);
    if (!parsed.success) {
      fail(ack, "VALIDATION_ERROR", "Invalid payload", parsed.error.format());
      return;
    }
    const { documentId, update } = parsed.data;

    try {
      const outcome = sessions.applyAwarenessUpdate(client, documentId, update);
      switch (outcome.status) {
        case "APPLIED":
          reply(ack, { success: true, data: { documentId } });
          return;
        case "NOT_JOINED":
          fail(ack, "NOT_JOINED", "Join the document before sending presence");
          return;
        case "FORBIDDEN":
          fail(ack, "FORBIDDEN", "Presence entry belongs to another connection");
          return;
        case "LIMIT_EXCEEDED":
          fail(ack, "LIMIT_EXCEEDED", "Too many presence entries on this connection");
          return;
        case "INVALID_UPDATE":
          fail(ack, "INVALID_UPDATE", "Invalid presence update");
          return;
      }
    } catch (err) {
      logger.error(
        { err, userId, documentId, socketId: socket.id },
        "Unexpected error in awareness:update handler",
      );
      fail(ack, "INTERNAL_ERROR", "Failed to apply presence update");
    }
  });

  // ─── doc:leave ─────────────────────────────────────────────────────────
  socket.on("doc:leave", (payload: unknown, ack?: unknown) => {
    const parsed = docLeavePayloadSchema.safeParse(payload);
    if (!parsed.success) {
      fail(ack, "VALIDATION_ERROR", "Invalid payload", parsed.error.format());
      return;
    }
    const { documentId } = parsed.data;
    try {
      // Idempotent: leaving a document that was never joined succeeds
      sessions.leave(socket.id, documentId);
      reply(ack, { success: true, data: { documentId } });
    } catch (err) {
      logger.error(
        { err, userId, documentId, socketId: socket.id },
        "Unexpected error in doc:leave handler",
      );
      fail(ack, "INTERNAL_ERROR", "Failed to leave document");
    }
  });

  socket.on("disconnect", () => {
    try {
      sessions.leaveAll(socket.id);
    } catch (err) {
      logger.error({ err, userId, socketId: socket.id }, "Failed to leave documents on disconnect");
    }
  });
}

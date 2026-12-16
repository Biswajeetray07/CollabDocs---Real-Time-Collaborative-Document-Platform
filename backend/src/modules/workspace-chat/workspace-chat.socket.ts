import type { Socket } from "socket.io";
import {
  membershipRepository,
  type MembershipRepository,
} from "../memberships/membership.repository.js";
import { chatRoomPayloadSchema } from "./workspace-chat.validator.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";
import type { WorkspaceRole } from "../../generated/prisma/client.js";

/** Outcome of the locked membership check and room join inside chat:join's transaction. */
type ChatJoinOutcome =
  | { status: "JOINED"; role: WorkspaceRole }
  | { status: "NOT_MEMBER" }
  | { status: "DISCONNECTED" };

export interface SocketSuccessResponse<T> {
  success: true;
  data: T;
}

export type SocketErrorCode = "VALIDATION_ERROR" | "NOT_FOUND" | "UNAUTHORIZED" | "INTERNAL_ERROR";

/** `C`: the error codes an event can return (other modules widen the default set). */
export interface SocketErrorResponse<C extends string = SocketErrorCode> {
  success: false;
  error: {
    code: C;
    message: string;
    details?: unknown;
  };
}

export type SocketResponse<T, C extends string = SocketErrorCode> =
  | SocketSuccessResponse<T>
  | SocketErrorResponse<C>;

export interface ChatJoinData {
  room: string;
  workspaceId: string;
  role: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER";
}

export interface ChatLeaveData {
  room: string;
  workspaceId: string;
}

/**
 * Invokes an acknowledgement callback defensively:
 * - Checks that ack is a function.
 * - Handles missing or non-function callbacks without throwing.
 * - Catches any synchronous error inside the client's callback.
 */
export function safeAck<T, C extends string = SocketErrorCode>(
  ack: unknown,
  response: SocketResponse<T, C>,
): void {
  if (typeof ack === "function") {
    try {
      ack(response);
    } catch (err) {
      logger.warn(
        { err },
        "Error invoking socket event acknowledgement callback",
      );
    }
  }
}

/**
 * Canonical server-constructed room name for a workspace chat.
 * Clients cannot specify arbitrary room names.
 */
export function getWorkspaceChatRoom(workspaceId: string): string {
  return `workspace:${workspaceId}:chat`;
}

/**
 * Registers workspace chat room join and leave event handlers for a connected socket.
 */
export function registerWorkspaceChatSocketHandlers(
  socket: Socket,
  membershipRepo: MembershipRepository = membershipRepository,
  db: typeof prisma = prisma,
): void {
  // ─── 1. chat:join ────────────────────────────────────────────────────────
  socket.on("chat:join", async (payload: unknown, ack?: unknown) => {
    // Set once socket.join ran (inside the transaction callback), so a failure after it
    // (e.g. the commit) leaves the room again
    const joinState: { room: string | null } = { room: null };
    try {
      // 1. Validate payload using strict Zod schema
      const parseResult = chatRoomPayloadSchema.safeParse(payload);
      if (!parseResult.success) {
        safeAck(ack, {
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid payload",
            details: parseResult.error.format(),
          },
        });
        return;
      }

      const { workspaceId } = parseResult.data;

      // 2. Identify actor strictly from authenticated socket data (never trust client payload)
      const actorUserId = socket.data?.userId;
      if (!actorUserId) {
        safeAck(ack, {
          success: false,
          error: {
            code: "UNAUTHORIZED",
            message: "Unauthorized",
          },
        });
        return;
      }

      const room = getWorkspaceChatRoom(workspaceId);

      // 3–7. RT-01: lock the membership row FOR KEY SHARE and join the room while the lock is
      //    held, in one short transaction. Membership removal and leaving lock the same row
      //    FOR UPDATE before deleting it and evict sockets only after committing, so:
      //    - if this lock is taken first, the revocation waits until this transaction commits;
      //      the socket is already in the room and the post-commit eviction removes it;
      //    - if the revocation locks first, this waits, then finds no row (NOT_FOUND) and never
      //      joins.
      //    A plain lookup could not prevent the race: its snapshot could predate the removal's
      //    commit while its result arrived after the eviction had already run.
      const outcome = await db.$transaction(
        async (tx): Promise<ChatJoinOutcome> => {
          const membership = await membershipRepo.lockMembershipForKeyShare(
            workspaceId,
            actorUserId,
            tx,
          );

          // Lifecycle safety: verify socket is still connected after the async DB lookup
          if (!socket.connected) {
            return { status: "DISCONNECTED" };
          }

          // Anti-Enumeration: not an active member
          if (!membership) {
            return { status: "NOT_MEMBER" };
          }

          // Join server-constructed room (all active workspace roles OWNER, ADMIN, EDITOR,
          // VIEWER are permitted) before the lock is released
          await socket.join(room);
          joinState.room = room;
          return { status: "JOINED", role: membership.role };
        },
        {
          maxWait: 10000,
          timeout: 10000,
        },
      );

      if (outcome.status === "DISCONNECTED") {
        logger.warn(
          { userId: actorUserId, workspaceId, socketId: socket.id },
          "Socket disconnected after membership lookup. Aborting room join.",
        );
        safeAck(ack, {
          success: false,
          error: {
            code: "INTERNAL_ERROR",
            message: "Socket disconnected before room join could complete",
          },
        });
        return;
      }

      // 5. Anti-Enumeration: return NOT_FOUND if actor is not an active member
      if (outcome.status === "NOT_MEMBER") {
        safeAck(ack, {
          success: false,
          error: {
            code: "NOT_FOUND",
            message: "Workspace not found",
          },
        });
        return;
      }

      const role = outcome.role;

      // 8. Lifecycle safety: verify socket is still connected after the awaited join
      if (!socket.connected) {
        logger.warn(
          { userId: actorUserId, workspaceId, socketId: socket.id },
          "Socket disconnected after joining room. Aborting acknowledgement.",
        );
        safeAck(ack, {
          success: false,
          error: {
            code: "INTERNAL_ERROR",
            message: "Socket disconnected before room join could complete",
          },
        });
        return;
      }

      logger.info(
        {
          userId: actorUserId,
          workspaceId,
          room,
          role,
          socketId: socket.id,
        },
        "User successfully joined workspace chat room",
      );

      safeAck(ack, {
        success: true,
        data: {
          room,
          workspaceId,
          role,
        },
      });
    } catch (error) {
      logger.error(
        { err: error, userId: socket.data?.userId, socketId: socket.id },
        "Unexpected error in chat:join handler",
      );
      // The join was not confirmed (e.g. the transaction failed to commit): do not leave the
      // socket in a room the client was told it failed to join
      if (joinState.room) {
        try {
          await socket.leave(joinState.room);
        } catch (leaveError) {
          logger.warn(
            { err: leaveError, socketId: socket.id, room: joinState.room },
            "Failed to leave workspace chat room after a failed join",
          );
        }
      }
      safeAck(ack, {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Failed to join workspace chat room",
        },
      });
    }
  });

  // ─── 2. chat:leave ───────────────────────────────────────────────────────
  socket.on("chat:leave", async (payload: unknown, ack?: unknown) => {
    try {
      // 1. Validate payload using strict Zod schema
      const parseResult = chatRoomPayloadSchema.safeParse(payload);
      if (!parseResult.success) {
        safeAck(ack, {
          success: false,
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid payload",
            details: parseResult.error.format(),
          },
        });
        return;
      }

      const { workspaceId } = parseResult.data;
      const room = getWorkspaceChatRoom(workspaceId);

      // 2. Idempotent room leave
      //    If socket was never in the room or was already removed, socket.leave is a safe no-op.
      if (socket.connected) {
        await socket.leave(room);
      }

      logger.info(
        { userId: socket.data?.userId, workspaceId, room, socketId: socket.id },
        "User left workspace chat room",
      );

      safeAck(ack, {
        success: true,
        data: {
          room,
          workspaceId,
        },
      });
    } catch (error) {
      logger.error(
        { err: error, userId: socket.data?.userId, socketId: socket.id },
        "Unexpected error in chat:leave handler",
      );
      safeAck(ack, {
        success: false,
        error: {
          code: "INTERNAL_ERROR",
          message: "Failed to leave workspace chat room",
        },
      });
    }
  });
}

import { getIO, getUserRoom } from "../../lib/socket.js";
import { getWorkspaceChatRoom } from "../workspace-chat/workspace-chat.socket.js";
import { logger } from "../../lib/logger.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";

// ─── Event Payloads ──────────────────────────────────────────────────────────

// WORKSPACE_DELETED (RT-02): sent to every member after a workspace deletion commits.
export type MembershipRevocationReason = "REMOVED" | "LEFT" | "WORKSPACE_DELETED";

export interface WorkspaceMembershipRevokedPayload {
  workspaceId: string;
  reason: MembershipRevocationReason;
}

// ─── Emitter Interface ───────────────────────────────────────────────────────

export interface MembershipSocketEmitterInterface {
  emitMembershipRevoked(
    userId: string,
    workspaceId: string,
    reason: MembershipRevocationReason,
  ): Promise<void>;
}

// ─── Emitter Implementation ──────────────────────────────────────────────────

/**
 * Dedicated emitter for membership revocation real-time events and room eviction.
 * Scoped strictly to Socket.IO communication without business logic or database access.
 */
export class MembershipSocketEmitter implements MembershipSocketEmitterInterface {
  /**
   * Handles membership revocation by:
   * 1. Evicting all user's connected sockets from the affected workspace chat room.
   * 2. Emitting `workspace:membership:revoked` to the user's personal user room.
   *
   * Both operations are independent and best-effort: failure in one does not block the other,
   * errors are logged with context, and the method never throws to the caller.
   */
  async emitMembershipRevoked(
    userId: string,
    workspaceId: string,
    reason: MembershipRevocationReason,
  ): Promise<void> {
    const userRoom = getUserRoom(userId);
    const workspaceChatRoom = getWorkspaceChatRoom(workspaceId);

    // ─── Operation A: Evict user's connected sockets from workspace chat room ───
    try {
      const io = getIO();
      await io.in(userRoom).socketsLeave(workspaceChatRoom);
    } catch (err) {
      logger.error(
        { err, userId, workspaceId, reason, userRoom, workspaceChatRoom },
        "Failed to evict user sockets from workspace chat room",
      );
    }

    // ─── Operation A2: Remove the user from the workspace's live editing sessions ──
    //     (best-effort and never throws: see collaborationHooks)
    collaborationHooks.membershipRevoked(workspaceId, userId);

    // ─── Operation B: Notify the user in their personal room ────────────────────
    try {
      const io = getIO();
      const payload: WorkspaceMembershipRevokedPayload = {
        workspaceId,
        reason,
      };
      await io.to(userRoom).emit("workspace:membership:revoked", payload);
    } catch (err) {
      logger.error(
        { err, userId, workspaceId, reason, userRoom },
        "Failed to emit workspace:membership:revoked event",
      );
    }
  }
}

export const membershipSocketEmitter: MembershipSocketEmitterInterface =
  new MembershipSocketEmitter();


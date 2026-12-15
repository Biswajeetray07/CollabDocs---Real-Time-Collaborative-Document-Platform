import { getIO, getUserRoom } from "../../lib/socket.js";
import { logger } from "../../lib/logger.js";

export type SessionRevocationReason =
  | "PASSWORD_CHANGED"
  | "PASSWORD_RESET"
  | "REFRESH_TOKEN_REUSE";

export interface AuthSocketEmitterInterface {
  disconnectUserSockets(userId: string, reason: SessionRevocationReason): Promise<void>;
}

/**
 * Forcibly disconnects every Socket.IO connection of one user (all tabs/devices) after a
 * security-sensitive revocation. Targets only the personal `user:<userId>` room, so other
 * users sharing workspace chat rooms are unaffected.
 *
 * Best effort: never throws. Call only after the revoking transaction has committed; a
 * failure is logged, and the user's stale access token is still rejected on reconnect.
 */
export class AuthSocketEmitter implements AuthSocketEmitterInterface {
  async disconnectUserSockets(
    userId: string,
    reason: SessionRevocationReason,
  ): Promise<void> {
    try {
      getIO().in(getUserRoom(userId)).disconnectSockets(true);
    } catch (err) {
      logger.error(
        { err, userId, reason },
        "Failed to disconnect user sockets after session revocation",
      );
    }
  }
}

export const authSocketEmitter: AuthSocketEmitterInterface = new AuthSocketEmitter();

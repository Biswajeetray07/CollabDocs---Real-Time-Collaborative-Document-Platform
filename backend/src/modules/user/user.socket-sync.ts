import { getIO, getUserRoom } from "../../lib/socket.js";
import { logger } from "../../lib/logger.js";

/**
 * Updates the name cached on the user's open sockets (socket.data.user is loaded once, at the
 * handshake), so live presence shows the new name without a reconnect. Best-effort: never throws.
 */
export async function syncConnectedUserName(userId: string, name: string | null): Promise<void> {
  try {
    const sockets = await getIO().in(getUserRoom(userId)).fetchSockets();
    for (const socket of sockets) {
      socket.data.user = { ...socket.data.user, name };
    }
  } catch (err) {
    logger.error({ err, userId }, "Failed to update the user's name on their open sockets");
  }
}

import type { SocketConnectionHandler } from "./lib/socket.js";
import { registerWorkspaceChatSocketHandlers } from "./modules/workspace-chat/workspace-chat.socket.js";

/**
 * MAINT-04: the application's Socket.IO connection handlers, wired in one place (the
 * composition root) instead of inside lib/socket.ts. server.ts passes this list to
 * initSocketServer; tests that need the real wiring pass the same list.
 *
 * A new real-time module adds its handler here.
 */
export const socketConnectionHandlers: readonly SocketConnectionHandler[] = [
  // Wrapped so it is always called with the socket only (its optional dependency
  // parameters keep their production defaults).
  (socket) => registerWorkspaceChatSocketHandlers(socket),
];

import type { SocketConnectionHandler } from "./lib/socket.js";
import { registerWorkspaceChatSocketHandlers } from "./modules/workspace-chat/workspace-chat.socket.js";
import { registerAuthRenewSocketHandler } from "./modules/auth/auth.socket.js";
import { registerCollaborationSocketHandlers } from "./modules/collaboration/collab.socket.js";
import { CollaborationSessionManager } from "./modules/collaboration/collab.session-manager.js";
import { registerCollaborationHooks } from "./modules/collaboration/collab.hooks.js";

/**
 * Live collaborative editing sessions (one in-memory manager per server process).
 * Registered as the target of collaborationHooks, so document/folder/workspace deletion,
 * membership and access changes, and version restores reach the open sessions.
 * server.ts calls `collaborationSessions.shutdown()` before closing Socket.IO and the database.
 */
export const collaborationSessions = new CollaborationSessionManager();
registerCollaborationHooks(collaborationSessions);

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
  (socket) => registerAuthRenewSocketHandler(socket),
  (socket) => registerCollaborationSocketHandlers(socket, collaborationSessions),
];

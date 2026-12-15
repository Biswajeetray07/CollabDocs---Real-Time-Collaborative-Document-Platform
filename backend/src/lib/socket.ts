import { Server, type ServerOptions, type Socket } from "socket.io";
import type { Server as HttpServer } from "node:http";
import { env } from "../config/env.js";
import { logger } from "./logger.js";
import {
  socketAuthMiddleware,
  setupSocketExpiration,
} from "../middleware/socket-auth.middleware.js";

/**
 * MAINT-04: a feature module's per-connection setup (e.g. registering its event handlers).
 * This file is infrastructure and imports no feature module: the application passes its
 * handlers in (see src/socket-handlers.ts), so a new real-time feature never edits this file.
 */
export type SocketConnectionHandler = (socket: Socket) => void;

let io: Server | null = null;

/**
 * Canonical room name for a user's personal Socket.IO room.
 * Used to target or evict all connected sockets for a specific user across devices/tabs.
 */
export function getUserRoom(userId: string): string {
  return `user:${userId}`;
}

/**
 * Initializes the central Socket.IO server bound to the provided Node.js HTTP server.
 * Ensures a single shared instance across the application.
 *
 * `connectionHandlers` run, in order, for every authenticated socket that has joined its
 * personal room; a socket rejected before that never reaches any handler. A handler that
 * throws is logged and does not prevent the others from running.
 */
export function initSocketServer(
  httpServer: HttpServer,
  options?: Partial<ServerOptions>,
  connectionHandlers: readonly SocketConnectionHandler[] = [],
): Server {
  if (io) {
    return io;
  }

  // Determine allowed origin based on current environment.
  // In development, allow the local Vite dev server.
  // In production, disallow cross-origin WebSocket connections by default
  // (assumes same-origin reverse-proxy or caller-supplied options) avoiding broad wildcards.
  const corsOrigin =
    env.NODE_ENV === "production"
      ? false
      : ["http://localhost:5173", "http://127.0.0.1:5173"];

  io = new Server(httpServer, {
    cors: {
      origin: corsOrigin,
      credentials: true,
    },
    ...options,
  });

  // 1. Register authentication middleware before accepting connections
  io.use(socketAuthMiddleware);

  // 2. Enforce JWT expiration, personal room joining, and register handlers on authenticated connections
  io.on("connection", async (socket) => {
    setupSocketExpiration(socket);

    const userId = socket.data?.userId;
    if (!userId || typeof userId !== "string" || userId.trim().length === 0) {
      logger.error(
        { socketId: socket.id },
        "Connected socket missing valid authenticated userId in socket.data. Disconnecting socket.",
      );
      socket.disconnect(true);
      return;
    }

    try {
      await socket.join(getUserRoom(userId));
    } catch (err) {
      logger.error(
        { err, userId, socketId: socket.id },
        "Failed to join personal user room. Disconnecting socket.",
      );
      socket.disconnect(true);
      return;
    }

    for (const handler of connectionHandlers) {
      try {
        handler(socket);
      } catch (err) {
        logger.error(
          { err, userId, socketId: socket.id, handler: handler.name || "anonymous" },
          "Socket connection handler failed",
        );
      }
    }
  });

  return io;
}

/**
 * Accessor for the central Socket.IO instance.
 * Throws an informative error if accessed prior to server initialization.
 */
export function getIO(): Server {
  if (!io) {
    throw new Error(
      "Socket.IO has not been initialized. Call initSocketServer() first.",
    );
  }
  return io;
}

/**
 * Closes the central Socket.IO server, disconnecting all sockets and closing the attached HTTP server.
 * Resets the internal singleton reference to null for safe shutdown and testing.
 */
export async function closeSocketServer(): Promise<void> {
  if (!io) {
    return;
  }

  const currentIO = io;
  io = null;

  await currentIO.close();
}


import type { Socket } from "socket.io";
import { z } from "zod";
import { verifyAccessToken, type VerifiedAccessTokenPayload } from "../../lib/jwt.js";
import { logger } from "../../lib/logger.js";
import { setupSocketExpiration } from "../../middleware/socket-auth.middleware.js";
import { userRepository } from "../user/user.repository.js";
import { safeAck } from "../workspace-chat/workspace-chat.socket.js";

/** Minimum time between two auth:renew attempts on one socket. */
export const AUTH_RENEW_MIN_INTERVAL_MS = 10_000;

export type AuthRenewErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

export interface AuthRenewData {
  /** New expiry of this connection, in seconds since the epoch (the token's exp). */
  expiresAt: number;
}

const authRenewPayloadSchema = z
  .object({
    token: z.string().trim().min(1, "Token cannot be empty").max(4096, "Token is too long"),
  })
  .strict();

export interface AuthRenewDependencies {
  verify: (token: string) => VerifiedAccessTokenPayload;
  findUser: (userId: string) => Promise<{ id: string; tokenVersion: number } | null>;
  now: () => number;
}

const defaultDependencies: AuthRenewDependencies = {
  verify: verifyAccessToken,
  findUser: (userId) => userRepository.findById(userId),
  now: Date.now,
};

const LAST_RENEW_AT = Symbol.for("collabdocs.socket.lastAuthRenewAt");

/**
 * auth:renew { token } → { expiresAt }
 *
 * Sockets authenticate once, at the handshake, and are disconnected when that access token
 * expires (setupSocketExpiration). A client that refreshes its access token over HTTP sends
 * the new one here, so a long editing session keeps its connection (no reconnect, no resync).
 *
 * The new token gets the same checks as the handshake: valid signature and purpose, not
 * expired, same user as the socket, and not revoked (token version). On success the expiry
 * timer is replaced with one for the new token. On failure nothing changes: the socket still
 * disconnects when its current token expires. At most one attempt per 10 seconds per socket.
 */
export function registerAuthRenewSocketHandler(
  socket: Socket,
  dependencies: AuthRenewDependencies = defaultDependencies,
): void {
  socket.on("auth:renew", async (payload: unknown, ack?: unknown) => {
    const fail = (code: AuthRenewErrorCode, message: string) =>
      safeAck<AuthRenewData, AuthRenewErrorCode>(ack, {
        success: false,
        error: { code, message },
      });

    try {
      const now = dependencies.now();
      const holder = socket as unknown as Record<symbol, number | undefined>;
      const lastAttempt = holder[LAST_RENEW_AT];
      if (lastAttempt !== undefined && now - lastAttempt < AUTH_RENEW_MIN_INTERVAL_MS) {
        fail("RATE_LIMITED", "Token renewal attempted too often");
        return;
      }
      holder[LAST_RENEW_AT] = now;

      const parsed = authRenewPayloadSchema.safeParse(payload);
      if (!parsed.success) {
        fail("VALIDATION_ERROR", "Invalid payload");
        return;
      }

      let verified: VerifiedAccessTokenPayload;
      try {
        verified = dependencies.verify(parsed.data.token);
      } catch {
        fail("UNAUTHORIZED", "Invalid or expired access token");
        return;
      }
      if (verified.exp * 1000 <= now) {
        fail("UNAUTHORIZED", "Invalid or expired access token");
        return;
      }

      const socketUserId = socket.data?.userId;
      if (typeof socketUserId !== "string" || verified.userId !== socketUserId) {
        fail("UNAUTHORIZED", "Token belongs to a different user");
        return;
      }

      const user = await dependencies.findUser(verified.userId);
      if (!user) {
        fail("UNAUTHORIZED", "User no longer exists");
        return;
      }
      if (verified.tv !== user.tokenVersion) {
        fail("UNAUTHORIZED", "Access token has been revoked");
        return;
      }

      if (!socket.connected) {
        return;
      }

      socket.data.tokenExp = verified.exp;
      // Replaces the socket's single expiry timer (see setupSocketExpiration)
      setupSocketExpiration(socket);

      safeAck<AuthRenewData, AuthRenewErrorCode>(ack, {
        success: true,
        data: { expiresAt: verified.exp },
      });
    } catch (err) {
      logger.error(
        { err, userId: socket.data?.userId, socketId: socket.id },
        "Unexpected error in auth:renew handler",
      );
      fail("INTERNAL_ERROR", "Failed to renew authentication");
    }
  });
}

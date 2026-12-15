import type { Socket } from "socket.io";
import {
  verifyAccessToken,
  type VerifiedAccessTokenPayload,
} from "../lib/jwt.js";
import { userRepository } from "../modules/user/user.repository.js";
import { isDatabaseConnectionError } from "./error.middleware.js";
import { logger } from "../lib/logger.js";

/**
 * Socket.IO authentication middleware.
 *
 * Requirements:
 * 1. Extract token from socket.handshake.auth?.token.
 * 2. Reject if token is missing, null, empty, or not a string.
 * 3. Verify token signature and expiration using existing verifyAccessToken().
 * 4. Retrieve user record from PostgreSQL using userRepository.findById().
 * 5. Handle transient database connection drops with a bounded single retry.
 * 6. Reject if user does not exist ("User no longer exists").
 * 7. Attach authenticated user and userId to socket.data.
 * 8. Attach tokenExp for server-side expiration scheduling.
 * 9. Call next() only on success.
 */
export async function socketAuthMiddleware(
  socket: Socket,
  next: (err?: Error) => void,
): Promise<void> {
  try {
    const rawToken = socket.handshake.auth?.token;

    if (rawToken === undefined || rawToken === null) {
      return next(new Error("Authentication token is missing"));
    }

    if (typeof rawToken !== "string") {
      return next(new Error("Authentication token must be a string"));
    }

    const token = rawToken.trim();
    if (token.length === 0) {
      return next(new Error("Authentication token cannot be empty"));
    }

    // Verify JWT signature and expiration claim
    let payload: VerifiedAccessTokenPayload;
    try {
      payload = verifyAccessToken(token);
    } catch (err: any) {
      if (
        err?.name === "TokenExpiredError" ||
        err?.message?.toLowerCase().includes("expired")
      ) {
        return next(new Error("Access token has expired"));
      }
      return next(new Error("Invalid access token"));
    }

    // Defensive check: reject if exp timestamp is in the past
    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp <= nowSec) {
      return next(new Error("Access token has expired"));
    }

    // Query user with bounded single retry for transient DB connection errors
    let user;
    try {
      user = await userRepository.findById(payload.userId);
    } catch (dbError) {
      if (isDatabaseConnectionError(dbError)) {
        logger.warn(
          { userId: payload.userId, err: dbError },
          "Transient database connection drop during socket auth. Attempting single retry.",
        );
        try {
          user = await userRepository.findById(payload.userId);
        } catch (retryError) {
          logger.error(
            { userId: payload.userId, err: retryError },
            "Persistent database error during socket auth retry.",
          );
          return next(new Error("Authentication service unavailable"));
        }
      } else {
        logger.error(
          { userId: payload.userId, err: dbError },
          "Database error during socket auth.",
        );
        return next(new Error("Authentication service unavailable"));
      }
    }

    if (!user) {
      return next(new Error("User no longer exists"));
    }

    // Reject tokens issued before the user's sessions were revoked
    if (payload.tv !== user.tokenVersion) {
      return next(new Error("Access token has been revoked"));
    }

    // Attach authenticated identity to socket.data (tokenVersion deliberately excluded)
    socket.data.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      isEmailVerified: user.isEmailVerified,
      createdAt: user.createdAt,
    };
    socket.data.userId = user.id;
    socket.data.tokenExp = payload.exp;

    next();
  } catch (error) {
    logger.error({ err: error }, "Unexpected error during socket authentication");
    next(new Error("Authentication service unavailable"));
  }
}

/**
 * Maximum delay supported by Node.js 32-bit signed integer timers (2^31 - 1 ms ~ 24.85 days).
 * Passing a value larger than this causes Node.js to warn and execute after 1 ms.
 */
export const MAX_TIMER_DELAY_MS = 2_147_483_647;

const EXPIRATION_CLEANUP_SYMBOL = Symbol.for(
  "collabdocs.socket.expirationCleanup",
);

/**
 * Enforces server-side disconnection when the access token reaches its expiration.
 *
 * Requirements:
 * 1. Validate tokenExp explicitly: number type, finite numeric value, positive timestamp.
 * 2. If invalid or already expired, immediately disconnect socket and return null.
 * 3. Safely handle Node.js 32-bit signed timer limit (MAX_TIMER_DELAY_MS).
 * 4. For lifetimes > MAX_TIMER_DELAY_MS, schedule bounded interval and recalculate remaining time.
 * 5. Disconnect socket when verified JWT expiration is reached.
 * 6. Never rely on client-supplied expiration values.
 * 7. Ensure only one active expiration timer exists per socket.
 * 8. Clean up timer and prevent further scheduling when socket disconnects.
 * 9. Call unref() on scheduled timers where supported.
 */
export function setupSocketExpiration(socket: Socket): NodeJS.Timeout | null {
  const tokenExp = socket.data?.tokenExp;

  // 1. Explicit validation: number type, finite numeric value, positive timestamp
  if (
    typeof tokenExp !== "number" ||
    !Number.isFinite(tokenExp) ||
    tokenExp <= 0
  ) {
    socket.disconnect(true);
    return null;
  }

  // 2. Ensure only one active expiration timer exists per socket by cleaning up any previous timer
  if (typeof (socket as any)[EXPIRATION_CLEANUP_SYMBOL] === "function") {
    (socket as any)[EXPIRATION_CLEANUP_SYMBOL]();
  }

  // 3. If socket is already disconnected, fail fast and do not schedule
  if ((socket as any).connected === false) {
    socket.disconnect(true);
    return null;
  }

  const tokenExpMs = tokenExp * 1000;
  if (!Number.isFinite(tokenExpMs)) {
    socket.disconnect(true);
    return null;
  }
  const initialRemainingMs = tokenExpMs - Date.now();

  // If already expired, immediately disconnect
  if (initialRemainingMs <= 0) {
    socket.disconnect(true);
    return null;
  }

  let isCleanedUp = false;
  let currentTimer: NodeJS.Timeout | null = null;

  const cleanup = () => {
    if (isCleanedUp) {
      return;
    }
    isCleanedUp = true;
    if (currentTimer) {
      clearTimeout(currentTimer);
      currentTimer = null;
    }
    if ((socket as any)[EXPIRATION_CLEANUP_SYMBOL] === cleanup) {
      delete (socket as any)[EXPIRATION_CLEANUP_SYMBOL];
    }
    if (typeof socket.off === "function") {
      socket.off("disconnect", cleanup);
    }
  };

  (socket as any)[EXPIRATION_CLEANUP_SYMBOL] = cleanup;
  socket.once("disconnect", cleanup);

  const scheduleNext = () => {
    if (isCleanedUp || (socket as any).connected === false) {
      cleanup();
      return;
    }

    const remainingMs = tokenExpMs - Date.now();
    if (remainingMs <= 0) {
      cleanup();
      logger.info(
        { userId: socket.data?.userId, socketId: socket.id },
        "Access token expired. Forcibly disconnecting socket.",
      );
      socket.disconnect(true);
      return;
    }

    const delay = Math.min(remainingMs, MAX_TIMER_DELAY_MS);
    currentTimer = setTimeout(scheduleNext, delay);
    currentTimer.unref?.();
  };

  const initialDelay = Math.min(initialRemainingMs, MAX_TIMER_DELAY_MS);
  currentTimer = setTimeout(scheduleNext, initialDelay);
  currentTimer.unref?.();

  return currentTimer;
}


import { rateLimit } from "../../middleware/rate-limit.middleware.js";

const MINUTE_MS = 60 * 1000;

/** Chat messages one user may send per minute, across all their workspaces. */
export const SEND_MESSAGE_MINUTE_LIMIT = 30;

/**
 * Every message is stored and broadcast to everyone in the workspace's chat room. Nobody types
 * more than one message every two seconds for a whole minute, so this only stops scripts and
 * runaway clients. Keyed on the authenticated user (placed after `authenticate`); every request
 * counts, successful or not. In-process, like the other limits.
 */
export const sendMessageUserLimit = rateLimit({
  name: "chat-send:user",
  windowMs: MINUTE_MS,
  max: SEND_MESSAGE_MINUTE_LIMIT,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

/** Clears the chat rate-limit windows (tests only). */
export function resetChatRateLimits(): void {
  sendMessageUserLimit.limiter.reset();
}

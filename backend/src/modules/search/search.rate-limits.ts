import { rateLimit } from "../../middleware/rate-limit.middleware.js";

const MINUTE_MS = 60 * 1000;

/** Searches one user may run per minute, workspace and global searches together. */
export const SEARCH_MINUTE_LIMIT = 60;

/**
 * Every search reads the text out of every document in scope at query time, and the client
 * searches as you type (after a short pause). A person typing never gets near one search a
 * second for a whole minute, so this only stops scripts and runaway clients. Keyed on the
 * authenticated user (placed after `authenticate`); every request counts, successful or not.
 * In-process, like the other limits.
 */
export const searchUserLimit = rateLimit({
  name: "search:user",
  windowMs: MINUTE_MS,
  max: SEARCH_MINUTE_LIMIT,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

/** Clears the search rate-limit window (tests only). */
export function resetSearchRateLimits(): void {
  searchUserLimit.limiter.reset();
}

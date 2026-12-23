import { rateLimit } from "../../middleware/rate-limit.middleware.js";

const MINUTE_MS = 60 * 1000;

/** Versions one user may save per minute (each one stores a full copy of the document). */
export const SAVE_VERSION_MINUTE_LIMIT = 10;

/** Restores one user may make per minute (each one reloads the editor of everyone in the document). */
export const RESTORE_VERSION_MINUTE_LIMIT = 5;

/**
 * Saving a version stores a full copy of the document, and a restore replaces the live document
 * for everyone editing it. Neither is something a person does more than a few times a minute, so
 * these limits only stop scripts and runaway clients. Keyed on the authenticated user (placed
 * after `authenticate`); every request counts, successful or not. In-process, like the other limits.
 */
export const saveVersionUserLimit = rateLimit({
  name: "save-version:user",
  windowMs: MINUTE_MS,
  max: SAVE_VERSION_MINUTE_LIMIT,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

export const restoreVersionUserLimit = rateLimit({
  name: "restore-version:user",
  windowMs: MINUTE_MS,
  max: RESTORE_VERSION_MINUTE_LIMIT,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

/** Deletions one user may make per minute (owners and admins tidying up a history). */
export const DELETE_VERSION_MINUTE_LIMIT = 20;

export const deleteVersionUserLimit = rateLimit({
  name: "delete-version:user",
  windowMs: MINUTE_MS,
  max: DELETE_VERSION_MINUTE_LIMIT,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

/** Clears the version rate-limit windows (tests only). */
export function resetVersionRateLimits(): void {
  saveVersionUserLimit.limiter.reset();
  restoreVersionUserLimit.limiter.reset();
  deleteVersionUserLimit.limiter.reset();
}

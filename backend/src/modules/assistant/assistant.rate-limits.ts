import type { Request } from "express";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/** Assistant requests one user may make per minute, across all their workspaces. */
export const ASSISTANT_MINUTE_LIMIT = 20;
/** And per day: every request is a call to the model provider, which has its own quota. */
export const ASSISTANT_DAY_LIMIT = 300;

const userKey = (req: Request) => (req.user ? `user|${req.user.id}` : null);

export const assistantMinuteLimit = rateLimit({
  name: "assistant:user:minute",
  windowMs: MINUTE_MS,
  max: ASSISTANT_MINUTE_LIMIT,
  key: userKey,
});

export const assistantDayLimit = rateLimit({
  name: "assistant:user:day",
  windowMs: DAY_MS,
  max: ASSISTANT_DAY_LIMIT,
  key: userKey,
});

/** Ratings one user may send per minute (cheap, but they go to the logs). */
export const ASSISTANT_FEEDBACK_LIMIT = 30;

export const assistantFeedbackLimit = rateLimit({
  name: "assistant:feedback:minute",
  windowMs: MINUTE_MS,
  max: ASSISTANT_FEEDBACK_LIMIT,
  key: userKey,
});

/** Clears the assistant rate-limit windows (tests only). */
export function resetAssistantRateLimits(): void {
  assistantMinuteLimit.limiter.reset();
  assistantDayLimit.limiter.reset();
  assistantFeedbackLimit.limiter.reset();
}

import type { Request, Response, NextFunction, RequestHandler } from "express";
import { env } from "../config/env.js";
import { TooManyRequestsError } from "../errors/app.error.js";
import { FixedWindowRateLimiter, type RateLimiterOptions } from "../lib/rate-limiter.js";
import { logger } from "../lib/logger.js";

/**
 * SEC-01: route-level rate limiting on top of FixedWindowRateLimiter.
 *
 * `key` derives the counting key from the request; returning null skips limiting for that
 * request (e.g. no email to count against). Over the limit, the request is passed to the
 * error handler as a TooManyRequestsError (429 + Retry-After). The limit, the status and the
 * message never depend on whether an account exists, so a 429 reveals nothing about one.
 *
 * Enabled unless RATE_LIMIT_ENABLED is "false" (the test setup turns it off, so suites that
 * call the auth routes repeatedly are unaffected); `enabled` overrides that for tests of the
 * limiter itself. Read per request, so the setting is never captured at import time.
 */
export interface RateLimitMiddlewareOptions extends RateLimiterOptions {
  /** Short label for logs, e.g. "login:ip". */
  name: string;
  key: (req: Request, res: Response) => string | null;
  enabled?: boolean;
}

export type RateLimitMiddleware = RequestHandler & { limiter: FixedWindowRateLimiter };

export function rateLimit(options: RateLimitMiddlewareOptions): RateLimitMiddleware {
  const { name, key, enabled, ...limiterOptions } = options;
  const limiter = new FixedWindowRateLimiter(limiterOptions);

  const middleware = (req: Request, res: Response, next: NextFunction): void => {
    if (!(enabled ?? env.RATE_LIMIT_ENABLED)) {
      next();
      return;
    }

    const limitKey = key(req, res);
    if (limitKey === null) {
      next();
      return;
    }

    const result = limiter.hit(limitKey);
    if (result.allowed) {
      next();
      return;
    }

    // Safe metadata only: never the key, which can contain an email address or IP
    logger.warn({ limiter: name, method: req.method, path: req.path }, "Rate limit exceeded");
    next(new TooManyRequestsError(result.retryAfterSeconds));
  };

  return Object.assign(middleware, { limiter });
}

/** Client address as Express resolves it (honours `trust proxy`, see TRUST_PROXY). */
export function clientIp(req: Request): string {
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

/**
 * Normalized email from the validated body (validate() stores the parsed body on
 * res.locals.body), or null when there is none. Use after validate(), so the key is the
 * same trimmed, lower-cased address the service sees.
 */
export function validatedEmail(res: Response): string | null {
  return validatedBodyField(res, "email");
}

/**
 * A string field of the validated body (see validatedEmail), or null when it is missing.
 * Use after validate(), so the key is built from the value the service sees.
 */
export function validatedBodyField(res: Response, field: string): string | null {
  const body = res.locals.body as Record<string, unknown> | undefined;
  const value = body?.[field];
  return typeof value === "string" ? value : null;
}

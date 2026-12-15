import type { CorsOptions } from "cors";
import type { Env } from "./env.js";

/**
 * API-01: REST CORS policy. Pure (no import-time side effects) so it can be unit-tested
 * with any environment.
 *
 * Socket.IO has its own, separate policy in `lib/socket.ts` (development: the same two
 * localhost origins; production: same-origin only). If the frontend and API are deployed
 * cross-origin in production, set CORS_ALLOWED_ORIGINS for REST; Socket.IO needs its own
 * follow-up in that case, because it does not read this setting.
 */

/** Local Vite dev server origins, matching `lib/socket.ts`. */
export const DEVELOPMENT_CORS_ORIGINS: readonly string[] = [
  "http://localhost:5173",
  "http://127.0.0.1:5173",
];

/**
 * The exact origins allowed to make credentialed cross-origin requests, or `false` for
 * same-origin only:
 * - CORS_ALLOWED_ORIGINS set: exactly those origins, in every environment.
 * - Unset outside production: the local Vite dev server origins.
 * - Unset in production: none (same-origin deployment behind a reverse proxy).
 */
export function resolveAllowedOrigins(
  config: Pick<Env, "NODE_ENV" | "CORS_ALLOWED_ORIGINS">,
): readonly string[] | false {
  if (config.CORS_ALLOWED_ORIGINS !== undefined) {
    return config.CORS_ALLOWED_ORIGINS;
  }
  return config.NODE_ENV === "production" ? false : DEVELOPMENT_CORS_ORIGINS;
}

export function buildCorsOptions(
  config: Pick<Env, "NODE_ENV" | "CORS_ALLOWED_ORIGINS">,
): CorsOptions {
  const allowedOrigins = resolveAllowedOrigins(config);

  return {
    // An exact-match allowlist, never a reflection of arbitrary request origins. A request
    // whose Origin is not listed (an untrusted site, "null", or no Origin header at all)
    // resolves to `false`, so the cors middleware adds no headers whatsoever and the request
    // continues unchanged; the browser then refuses the cross-origin read. (With a plain
    // array, cors still sends Access-Control-Allow-Credentials and the preflight lists to
    // origins it does not allow.) `false` for the whole policy disables CORS entirely.
    origin:
      allowedOrigins === false
        ? false
        : (requestOrigin, callback) => {
            callback(
              null,
              requestOrigin !== undefined && allowedOrigins.includes(requestOrigin)
                ? requestOrigin
                : false,
            );
          },
    credentials: true,
    methods: ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Content-Type", "Authorization"],
    exposedHeaders: ["Retry-After"],
    maxAge: 600,
  };
}

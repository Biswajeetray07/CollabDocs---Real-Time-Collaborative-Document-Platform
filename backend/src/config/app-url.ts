import type { Env } from "./env.js";

/** Local Vite dev server, the same origin the CORS defaults allow outside production. */
export const DEVELOPMENT_APP_URL = "http://localhost:5173";

/**
 * The frontend origin used to build links in emails, or null when there is none to use:
 * - APP_URL set: that origin, in every environment.
 * - Unset outside production: the local Vite dev server.
 * - Unset in production: null. Emails then carry no link (a localhost link would be broken),
 *   and server.ts logs a warning at startup.
 * Pure (no import-time side effects) so it can be unit-tested with any environment.
 */
export function resolveAppUrl(config: Pick<Env, "NODE_ENV" | "APP_URL">): string | null {
  if (config.APP_URL !== undefined) {
    return config.APP_URL;
  }
  return config.NODE_ENV === "production" ? null : DEVELOPMENT_APP_URL;
}

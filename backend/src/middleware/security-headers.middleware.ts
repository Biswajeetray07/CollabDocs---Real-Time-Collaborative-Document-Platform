import type { Request, Response, NextFunction } from "express";

/**
 * SEC-07: static security headers for the JSON API. Registered first in app.ts so every
 * response carries them, including CORS preflights, body-parser errors, 404s and errors.
 *
 * - nosniff: browsers must not reinterpret a JSON response as script or HTML.
 * - DENY / frame-ancestors 'none': API responses are never framed.
 * - default-src 'none': a JSON response never needs to load anything; this neutralizes a
 *   response that a browser is somehow made to render as a document. The frontend's pages
 *   replace it with their own policy (PAGE_CSP in lib/frontend.ts).
 * - no-referrer: no URL is leaked when anything is navigated to from an API response.
 *
 * HSTS is deliberately not set here: TLS termination and the production domain are not
 * defined in this repository, so it is deferred to the HTTPS reverse proxy / platform.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
};

export function securityHeaders(_req: Request, res: Response, next: NextFunction): void {
  for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
    res.setHeader(name, value);
  }
  next();
}

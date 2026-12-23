import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { Router, type Response } from "express";

/**
 * Production: this server also serves the built frontend, so the app, the API and Socket.IO
 * share one origin (production CORS and the SameSite=Lax refresh cookie expect that).
 * Resolved from this file, so it is the same from src/lib (tsx) and dist/lib (node).
 */
export const FRONTEND_DIST = fileURLToPath(new URL("../../../frontend/dist", import.meta.url));

/**
 * Security policy for the app's pages; replaces the API's `default-src 'none'`.
 * Fonts come from Fontshare and Google Fonts (see frontend/index.html). Inline styles are allowed because
 * the editor and React set style attributes. connect-src 'self' covers the API and the
 * same-origin Socket.IO connection.
 */
export const PAGE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline' https://api.fontshare.com https://fonts.googleapis.com",
  "font-src 'self' https://cdn.fontshare.com https://fonts.gstatic.com",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

/**
 * True for a browser navigation to an app route (e.g. /w/abc/d/xyz), which gets index.html so
 * React Router can handle it. API and Socket.IO paths and file requests (a last segment with a
 * dot, e.g. a missing /assets/*.js) are not pages: they keep their JSON 404.
 */
export function isPageRequest(method: string, urlPath: string): boolean {
  if (method !== "GET" && method !== "HEAD") return false;
  if (urlPath === "/api" || urlPath.startsWith("/api/")) return false;
  if (urlPath === "/socket.io" || urlPath.startsWith("/socket.io/")) return false;
  if (urlPath === "/health") return false;
  const lastSegment = urlPath.slice(urlPath.lastIndexOf("/") + 1);
  return !lastSegment.includes(".");
}

/** For every HTML page of the app. */
export function setPageHeaders(res: Response): void {
  res.setHeader("Content-Security-Policy", PAGE_CSP);
  // Always revalidate, so a new deploy is picked up on the next visit.
  res.setHeader("Cache-Control", "no-cache");
}

/** Serves frontend/dist. Fails at startup when the build is missing. */
export function frontendRouter(dist: string = FRONTEND_DIST): Router {
  const indexFile = path.join(dist, "index.html");
  if (!existsSync(indexFile)) {
    throw new Error(
      `Frontend build not found at ${dist}. Run "npm run build" in frontend/ (or at the project root) before starting in production.`,
    );
  }

  const router = Router();

  // Vite puts a content hash in every file name under /assets, so they never change: cache for a year.
  router.use(
    "/assets",
    express.static(path.join(dist, "assets"), { immutable: true, maxAge: "1y", index: false }),
  );

  // Other files from frontend/public (favicon.svg, ...), revalidated on each visit.
  router.use(
    express.static(dist, {
      index: false,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith(".html")) setPageHeaders(res);
      },
    }),
  );

  router.use((req, res, next) => {
    if (!isPageRequest(req.method, req.path)) return next();
    setPageHeaders(res);
    res.sendFile(indexFile, (err) => {
      // An aborted download has already sent its headers: nothing left to answer.
      if (err && !res.headersSent) next(err);
    });
  });

  return router;
}

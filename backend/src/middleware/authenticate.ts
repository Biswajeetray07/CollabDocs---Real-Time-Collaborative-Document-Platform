import type { Request, Response, NextFunction } from "express";
import { UnauthorizedError } from "../errors/app.error.js";
import { verifyAccessToken } from "../lib/jwt.js";
import { prisma } from "../lib/prisma.js";
import { isDatabaseConnectionError } from "./error.middleware.js";

/**
 * Authentication Middleware
 *
 * Responsibilities:
 * 1. Reads the Authorization header.
 * 2. Requires format: 'Bearer <accessToken>'.
 * 3. Verifies access JWT using verifyAccessToken().
 * 4. Extracts userId from token payload.
 * 5. Queries user from PostgreSQL with Prisma (selects only id, email, name).
 * 6. Attaches authenticated user to req.user.
 * 7. Calls next() on success, forwards UnauthorizedError on failure.
 * 8. Protects against transient idle database connection drops with bounded single retry.
 */
const AUTH_USER_SELECT = {
  id: true,
  email: true,
  name: true,
  isEmailVerified: true,
  createdAt: true,
  tokenVersion: true,
} as const;

/**
 * PERF-01: requests that have already passed this middleware in full. Several routers share a
 * mount prefix (six on /api/workspaces) and each registers `router.use(authenticate)`, so one
 * request can reach this middleware several times. The first pass does the complete check
 * (JWT, user lookup, tokenVersion); later passes for the SAME request object skip straight to
 * next(). Only this middleware adds entries, and only after a successful check, so client
 * input cannot mark a request. A WeakSet holds no request beyond its own lifetime, so nothing
 * is cached across requests: every new HTTP request is verified from scratch.
 */
const authenticatedRequests = new WeakSet<Request>();

export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
  if (authenticatedRequests.has(req)) {
    next();
    return;
  }

  try {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
      throw new UnauthorizedError("Authorization header is missing");
    }

    const [scheme, token] = authHeader.split(" ");

    if (scheme !== "Bearer" || !token) {
      throw new UnauthorizedError(
        "Invalid authorization format. Format must be: Bearer <token>",
      );
    }

    let payload;
    try {
      payload = verifyAccessToken(token);
    } catch {
      throw new UnauthorizedError("Invalid or expired access token");
    }

    // Query user with a bounded single retry for transient idle disconnects
    let user;
    try {
      user = await prisma.user.findUnique({
        where: { id: payload.userId },
        select: AUTH_USER_SELECT,
      });
    } catch (dbError) {
      if (isDatabaseConnectionError(dbError)) {
        // Safe single retry on fresh connection after pool evicts dead socket
        user = await prisma.user.findUnique({
          where: { id: payload.userId },
          select: AUTH_USER_SELECT,
        });
      } else {
        throw dbError;
      }
    }

    if (!user) {
      throw new UnauthorizedError("User no longer exists");
    }

    // Reject tokens issued before the user's sessions were revoked (password change,
    // password reset, refresh-token reuse). Uses the row already loaded: no extra query.
    if (payload.tv !== user.tokenVersion) {
      throw new UnauthorizedError("Access token has been revoked. Please log in again.");
    }

    // tokenVersion is deliberately not exposed on req.user
    req.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      isEmailVerified: user.isEmailVerified,
      createdAt: user.createdAt,
    };
    // Marked only on success, after req.user is set; every failure path throws above
    authenticatedRequests.add(req);
    next();
  } catch (error) {
    next(error);
  }
}

import type { Request, Response, NextFunction } from "express";
import { UnauthorizedError } from "../errors/app.error.js";
import { verifyAccessToken } from "../lib/jwt.js";
import { prisma } from "../lib/prisma.js";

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
 */
export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
): Promise<void> {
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

    const user = await prisma.user.findUnique({
      where: { id: payload.userId },
      select: {
        id: true,
        email: true,
        name: true,
        isEmailVerified: true,
        createdAt: true,
      },
    });

    if (!user) {
      throw new UnauthorizedError("User no longer exists");
    }

    req.user = user;
    next();
  } catch (error) {
    next(error);
  }
}

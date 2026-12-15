import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { authenticate } from "./authenticate.js";
import { prisma } from "../lib/prisma.js";
import { signAccessToken } from "../lib/jwt.js";
import { UnauthorizedError } from "../errors/app.error.js";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";

vi.mock("../lib/prisma.js", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(),
    },
  },
}));

const mockFindUnique = vi.mocked(prisma.user.findUnique);

describe("authenticate middleware", () => {
  const USER_ID = "00000000-0000-4000-8000-000000000001";
  let validToken: string;

  beforeEach(() => {
    vi.clearAllMocks();
    validToken = signAccessToken({ userId: USER_ID });
  });

  function createReq(authHeader?: string): Request {
    return {
      headers: authHeader ? { authorization: authHeader } : {},
    } as unknown as Request;
  }

  it("throws UnauthorizedError when Authorization header is missing", async () => {
    const req = createReq();
    const res = {} as Response;
    const next = vi.fn() as NextFunction;

    await authenticate(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
  });

  it("throws UnauthorizedError when token is malformed", async () => {
    const req = createReq("Bearer malformed.token");
    const res = {} as Response;
    const next = vi.fn() as NextFunction;

    await authenticate(req, res, next);
    expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
  });

  it("authenticates and attaches user to req.user", async () => {
    const mockUser = {
      id: USER_ID,
      email: "user@example.com",
      name: "Test User",
      isEmailVerified: true,
      createdAt: new Date(),
    };
    // DB row carries tokenVersion; req.user must not
    mockFindUnique.mockResolvedValueOnce({ ...mockUser, tokenVersion: 0 } as any);

    const req = createReq(`Bearer ${validToken}`);
    const res = {} as Response;
    const next = vi.fn() as NextFunction;

    await authenticate(req, res, next);

    expect(req.user).toEqual(mockUser);
    expect(next).toHaveBeenCalledWith();
    expect(mockFindUnique).toHaveBeenCalledTimes(1);
  });

  it("recovers via single bounded retry when first query hits transient connection closed (P1017)", async () => {
    const transientErr = new Error("Server has closed the connection");
    (transientErr as any).code = "P1017";
    (transientErr as any).cause = { kind: "ConnectionClosed" };

    const mockUser = {
      id: USER_ID,
      email: "user@example.com",
      name: "Test User",
      isEmailVerified: true,
      createdAt: new Date(),
    };

    // First attempt fails with P1017, second attempt succeeds on fresh pool client
    mockFindUnique.mockRejectedValueOnce(transientErr);
    mockFindUnique.mockResolvedValueOnce({ ...mockUser, tokenVersion: 0 } as any);

    const req = createReq(`Bearer ${validToken}`);
    const res = {} as Response;
    const next = vi.fn() as NextFunction;

    await authenticate(req, res, next);

    expect(mockFindUnique).toHaveBeenCalledTimes(2);
    expect(req.user).toEqual(mockUser);
    expect(next).toHaveBeenCalledWith();
  });

  it("forwards database connection error to next(error) if retry also fails without converting to UnauthorizedError", async () => {
    const transientErr = new Error("Server has closed the connection");
    (transientErr as any).code = "P1017";

    mockFindUnique.mockRejectedValue(transientErr);

    const req = createReq(`Bearer ${validToken}`);
    const res = {} as Response;
    const next = vi.fn() as NextFunction;

    await authenticate(req, res, next);

    // Exactly 2 attempts (initial + 1 bounded retry)
    expect(mockFindUnique).toHaveBeenCalledTimes(2);
    // Forwards the original database error, NOT UnauthorizedError
    expect(next).toHaveBeenCalledWith(transientErr);
    expect(next).not.toHaveBeenCalledWith(expect.any(UnauthorizedError));
  });

  it("does not retry permanent database errors (e.g. P1000), forwarding immediately after 1 attempt", async () => {
    const permanentErr = new Error("Authentication failed against database server");
    (permanentErr as any).code = "P1000";

    mockFindUnique.mockRejectedValueOnce(permanentErr);

    const req = createReq(`Bearer ${validToken}`);
    const res = {} as Response;
    const next = vi.fn() as NextFunction;

    await authenticate(req, res, next);

    expect(mockFindUnique).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledWith(permanentErr);
  });

  describe("token version (SEC-04)", () => {
    const dbUser = (tokenVersion: number) => ({
      id: USER_ID,
      email: "user@example.com",
      name: "Test User",
      isEmailVerified: true,
      createdAt: new Date(),
      tokenVersion,
    });

    async function run(token: string) {
      const req = createReq(`Bearer ${token}`);
      const next = vi.fn() as NextFunction;
      await authenticate(req, {} as Response, next);
      return { req, next };
    }

    it("accepts a token whose tv matches the user's current version, without a second query", async () => {
      mockFindUnique.mockResolvedValueOnce(dbUser(2) as any);

      const { req, next } = await run(signAccessToken({ userId: USER_ID, tv: 2 }));

      expect(next).toHaveBeenCalledWith();
      expect(req.user?.id).toBe(USER_ID);
      expect(req.user).not.toHaveProperty("tokenVersion");
      expect(mockFindUnique).toHaveBeenCalledTimes(1);
      expect(mockFindUnique.mock.calls[0][0]).toMatchObject({
        select: expect.objectContaining({ tokenVersion: true }),
      });
    });

    it("rejects a token issued before the version was incremented", async () => {
      mockFindUnique.mockResolvedValueOnce(dbUser(1) as any);

      const { req, next } = await run(signAccessToken({ userId: USER_ID, tv: 0 }));

      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect((next as any).mock.calls[0][0].message).toBe(
        "Access token has been revoked. Please log in again.",
      );
      expect(req.user).toBeUndefined();
    });

    it("accepts a legacy token without tv while the user's version is 0", async () => {
      mockFindUnique.mockResolvedValueOnce(dbUser(0) as any);

      const { next } = await run(signAccessToken({ userId: USER_ID }));

      expect(next).toHaveBeenCalledWith();
    });

    it("rejects a legacy token without tv once the user's version has been incremented", async () => {
      mockFindUnique.mockResolvedValueOnce(dbUser(1) as any);

      const { next } = await run(signAccessToken({ userId: USER_ID }));

      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
    });

    it("rejects a token carrying a newer tv than the database (never valid)", async () => {
      mockFindUnique.mockResolvedValueOnce(dbUser(1) as any);

      const { next } = await run(signAccessToken({ userId: USER_ID, tv: 2 }));

      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
    });
  });

  // ─── PERF-01: one full authentication pass per request ─────────────────────
  describe("per-request guard (PERF-01)", () => {
    const dbUser = {
      id: USER_ID,
      email: "user@example.com",
      name: "Test User",
      isEmailVerified: true,
      createdAt: new Date("2026-11-01T00:00:00.000Z"),
      tokenVersion: 0,
    };

    it("a second pass on the same request skips the lookup, calls next again and keeps req.user", async () => {
      mockFindUnique.mockResolvedValue(dbUser as any);
      const req = createReq(`Bearer ${validToken}`);
      const next = vi.fn() as NextFunction;

      await authenticate(req, {} as Response, next);
      const userAfterFirstPass = req.user;
      await authenticate(req, {} as Response, next);

      expect(mockFindUnique).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledTimes(2);
      expect(next).toHaveBeenNthCalledWith(1);
      expect(next).toHaveBeenNthCalledWith(2);
      expect(req.user).toBe(userAfterFirstPass);
      expect(req.user).toEqual({
        id: USER_ID,
        email: "user@example.com",
        name: "Test User",
        isEmailVerified: true,
        createdAt: dbUser.createdAt,
      });
    });

    it("two different request objects each perform their own lookup", async () => {
      mockFindUnique.mockResolvedValue(dbUser as any);

      await authenticate(createReq(`Bearer ${validToken}`), {} as Response, vi.fn() as NextFunction);
      await authenticate(createReq(`Bearer ${validToken}`), {} as Response, vi.fn() as NextFunction);

      expect(mockFindUnique).toHaveBeenCalledTimes(2);
    });

    it("a failed first pass does not mark the request: the next pass verifies again", async () => {
      // First pass: the user is gone (401)
      mockFindUnique.mockResolvedValueOnce(null);
      const req = createReq(`Bearer ${validToken}`);
      const firstNext = vi.fn() as NextFunction;

      await authenticate(req, {} as Response, firstNext);

      expect(firstNext).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(req.user).toBeUndefined();

      // Second pass on the same request runs the full check again
      mockFindUnique.mockResolvedValueOnce(dbUser as any);
      const secondNext = vi.fn() as NextFunction;

      await authenticate(req, {} as Response, secondNext);

      expect(mockFindUnique).toHaveBeenCalledTimes(2);
      expect(secondNext).toHaveBeenCalledWith();
      expect(req.user?.id).toBe(USER_ID);
    });

    it("a revoked token (tokenVersion mismatch) does not mark the request", async () => {
      mockFindUnique.mockResolvedValue({ ...dbUser, tokenVersion: 3 } as any);
      const req = createReq(`Bearer ${signAccessToken({ userId: USER_ID, tv: 1 })}`);

      const first = vi.fn() as NextFunction;
      const second = vi.fn() as NextFunction;
      await authenticate(req, {} as Response, first);
      await authenticate(req, {} as Response, second);

      expect(first).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(second).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect(mockFindUnique).toHaveBeenCalledTimes(2);
    });

    it.each([
      ["an invalid token", "Bearer not.a.valid.jwt"],
      ["a missing header", undefined],
    ])("%s is never skipped, even after another request authenticated", async (_label, header) => {
      mockFindUnique.mockResolvedValue(dbUser as any);
      await authenticate(createReq(`Bearer ${validToken}`), {} as Response, vi.fn() as NextFunction);

      const next = vi.fn() as NextFunction;
      await authenticate(createReq(header), {} as Response, next);

      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
    });

    it("an expired token is never skipped for a new request", async () => {
      mockFindUnique.mockResolvedValue(dbUser as any);
      // Correctly signed with the access secret, but expired 60 seconds ago
      const nowSeconds = Math.floor(Date.now() / 1000);
      const expired = jwt.sign(
        { userId: USER_ID, tv: 0, iat: nowSeconds - 120, exp: nowSeconds - 60 },
        env.JWT_ACCESS_SECRET,
      );

      const next = vi.fn() as NextFunction;
      await authenticate(createReq(`Bearer ${expired}`), {} as Response, next);

      expect(next).toHaveBeenCalledWith(expect.any(UnauthorizedError));
      expect((next as any).mock.calls[0][0].message).toBe("Invalid or expired access token");
      expect(mockFindUnique).not.toHaveBeenCalled();
    });
  });

  describe("token purpose (SEC-09)", () => {
    it("rejects a refresh-purpose token signed with the access secret with 401, before the user lookup", async () => {
      // What a refresh token would look like if both secrets were identical
      const disguised = jwt.sign({ userId: USER_ID, typ: "refresh" }, env.JWT_ACCESS_SECRET, {
        expiresIn: "7d",
      });
      const next = vi.fn() as NextFunction;

      await authenticate(createReq(`Bearer ${disguised}`), {} as Response, next);

      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as any).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error.statusCode).toBe(401);
      expect(error.message).toBe("Invalid or expired access token");
      expect(mockFindUnique).not.toHaveBeenCalled();
    });

    it("rejects an access token without typ with 401, before the user lookup", async () => {
      const untyped = jwt.sign({ userId: USER_ID }, env.JWT_ACCESS_SECRET, { expiresIn: "15m" });
      const next = vi.fn() as NextFunction;

      await authenticate(createReq(`Bearer ${untyped}`), {} as Response, next);

      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as any).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error.statusCode).toBe(401);
      expect(error.message).toBe("Invalid or expired access token");
      expect(mockFindUnique).not.toHaveBeenCalled();
    });
  });
});


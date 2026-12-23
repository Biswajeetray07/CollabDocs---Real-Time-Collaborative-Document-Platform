import { describe, it, expect, vi, afterEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { errorHandler, isDatabaseConnectionError } from "./error.middleware.js";
import { logger } from "../lib/logger.js";
import {
  BadRequestError,
  NotFoundError,
  ServiceUnavailableError,
  TooManyRequestsError,
} from "../errors/app.error.js";
import { Prisma } from "../generated/prisma/client.js";
import { z } from "zod";

function createMockResponse() {
  const res: Partial<Response> = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  res.set = vi.fn().mockReturnValue(res);
  return res as Response;
}

describe("error.middleware", () => {
  describe("isDatabaseConnectionError", () => {
    it("identifies confirmed transient Prisma connection codes (P1001, P1002, P1008, P1011, P1017)", () => {
      expect(isDatabaseConnectionError({ code: "P1017" })).toBe(true);
      expect(isDatabaseConnectionError({ code: "P1001" })).toBe(true);
      expect(isDatabaseConnectionError({ code: "P1002" })).toBe(true);
      expect(isDatabaseConnectionError({ code: "P1008" })).toBe(true);
      expect(isDatabaseConnectionError({ code: "P1011" })).toBe(true);
    });

    it("rejects permanent authentication and configuration errors (P1000, P1010, P2002)", () => {
      // P1000 is invalid database credentials (permanent)
      expect(
        isDatabaseConnectionError({
          code: "P1000",
          message: "Authentication failed against database server at 'ep-xyz.neon.tech'",
        }),
      ).toBe(false);

      // P1010 is user denied access (permanent)
      expect(isDatabaseConnectionError({ code: "P1010" })).toBe(false);

      // P2002 is unique constraint violation (operational)
      expect(isDatabaseConnectionError({ code: "P2002" })).toBe(false);
    });

    it("identifies nested DriverAdapterError in P2039 for transient socket drops (ConnectionClosed, SocketTimeout)", () => {
      // Structure produced by @prisma/adapter-pg DriverAdapterError
      const closedErr = {
        name: "PrismaClientKnownRequestError",
        code: "P2039",
        meta: {
          driverAdapterError: {
            name: "DriverAdapterError",
            cause: { kind: "ConnectionClosed" },
          },
        },
      };
      expect(isDatabaseConnectionError(closedErr)).toBe(true);

      const timeoutErr = {
        name: "PrismaClientKnownRequestError",
        code: "P2039",
        meta: {
          driverAdapterError: {
            name: "DriverAdapterError",
            cause: { kind: "SocketTimeout" },
          },
        },
      };
      expect(isDatabaseConnectionError(timeoutErr)).toBe(true);
    });

    it("identifies Postgres 08P01 / 57P01 within P2039 driverAdapterError", () => {
      const authTimeoutErr = {
        name: "PrismaClientKnownRequestError",
        code: "P2039",
        message: "Database error. Code: `08P01`. Message: `Authentication timed out`",
        meta: {
          driverAdapterError: {
            name: "DriverAdapterError",
            cause: {
              kind: "postgres",
              code: "08P01",
              severity: "FATAL",
              message: "Authentication timed out",
            },
          },
        },
      };
      expect(isDatabaseConnectionError(authTimeoutErr)).toBe(true);

      const shutdownErr = {
        name: "PrismaClientKnownRequestError",
        code: "P2039",
        meta: {
          driverAdapterError: {
            cause: {
              kind: "postgres",
              code: "57P01",
              message: "terminating connection due to administrator command",
            },
          },
        },
      };
      expect(isDatabaseConnectionError(shutdownErr)).toBe(true);
    });

    it("rejects permanent Postgres authentication failures (28P01) within P2039", () => {
      const badPasswordErr = {
        name: "PrismaClientKnownRequestError",
        code: "P2039",
        message: "Database error. Code: `28P01`. Message: `password authentication failed for user`",
        meta: {
          driverAdapterError: {
            cause: {
              kind: "AuthenticationFailed",
              code: "28P01",
              message: "password authentication failed for user 'neondb_owner'",
            },
          },
        },
      };
      expect(isDatabaseConnectionError(badPasswordErr)).toBe(false);
    });

    it("identifies raw system socket errors (ECONNRESET, ETIMEDOUT, ECONNREFUSED)", () => {
      expect(isDatabaseConnectionError({ code: "ECONNRESET" })).toBe(true);
      expect(isDatabaseConnectionError({ code: "ETIMEDOUT" })).toBe(true);
      expect(isDatabaseConnectionError({ code: "ECONNREFUSED" })).toBe(true);
    });

    it("returns false for ordinary runtime errors and nullish inputs", () => {
      expect(isDatabaseConnectionError(new Error("Cannot read property"))).toBe(false);
      expect(isDatabaseConnectionError(null)).toBe(false);
      expect(isDatabaseConnectionError(undefined)).toBe(false);
      expect(isDatabaseConnectionError("just a string")).toBe(false);
    });
  });

  describe("errorHandler", () => {
    it("handles operational AppErrors with their respective status codes", () => {
      const req = { originalUrl: "/test", method: "GET" } as Request;
      const res = createMockResponse();
      const next = vi.fn() as NextFunction;

      errorHandler(new BadRequestError("Bad parameter"), req, res, next);
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        error: { message: "Bad parameter", statusCode: 400 },
      });

      errorHandler(new NotFoundError("User not found"), req, res, next);
      expect(res.status).toHaveBeenCalledWith(404);

      errorHandler(new ServiceUnavailableError("DB down"), req, res, next);
      expect(res.status).toHaveBeenCalledWith(503);
    });

    it("answers TooManyRequestsError with 429 and a Retry-After header (SEC-01)", () => {
      const req = { originalUrl: "/api/auth/login", method: "POST" } as Request;
      const res = createMockResponse();
      const next = vi.fn() as NextFunction;

      errorHandler(new TooManyRequestsError(42.2), req, res, next);

      expect(res.set).toHaveBeenCalledWith("Retry-After", "43");
      expect(res.status).toHaveBeenCalledWith(429);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        error: { message: "Too many requests. Please try again later.", statusCode: 429 },
      });
    });

    it("never sends Retry-After for other AppErrors", () => {
      const req = { originalUrl: "/test", method: "GET" } as Request;
      const res = createMockResponse();
      const next = vi.fn() as NextFunction;

      errorHandler(new BadRequestError("Bad parameter"), req, res, next);

      expect(res.set).not.toHaveBeenCalled();
    });

    it("TooManyRequestsError always asks for at least one second", () => {
      expect(new TooManyRequestsError(0).retryAfterSeconds).toBe(1);
      expect(new TooManyRequestsError(-5).retryAfterSeconds).toBe(1);
    });

    it("converts database connection errors into 503 Service Unavailable with Retry-After header", () => {
      const req = { originalUrl: "/api/users/me", method: "GET" } as Request;
      const res = createMockResponse();
      const next = vi.fn() as NextFunction;

      const dbErr = new Error("Server has closed the connection");
      (dbErr as any).code = "P1017";
      (dbErr as any).cause = { kind: "ConnectionClosed" };

      errorHandler(dbErr, req, res, next);

      expect(res.set).toHaveBeenCalledWith("Retry-After", "2");
      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        error: {
          message: "Database service temporarily unavailable. Please try again shortly.",
          statusCode: 503,
        },
      });
    });

    it("treats permanent database authentication failures (P1000) as unhandled 500 errors, not 503", () => {
      const req = { originalUrl: "/api/users/me", method: "GET" } as Request;
      const res = createMockResponse();
      const next = vi.fn() as NextFunction;

      const p1000 = new Error("Authentication failed against database server");
      (p1000 as any).code = "P1000";

      errorHandler(p1000, req, res, next);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith(
        expect.objectContaining({
          success: false,
          error: expect.objectContaining({
            statusCode: 500,
          }),
        }),
      );
    });

    it("formats Zod validation errors as 400", () => {
      const req = {} as Request;
      const res = createMockResponse();
      const next = vi.fn() as NextFunction;

      const schema = z.object({ email: z.string() });
      const parsed = schema.safeParse({});
      expect(parsed.success).toBe(false);
      if (!parsed.success) {
        errorHandler(parsed.error, req, res, next);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({
          success: false,
          error: {
            message: "Validation failed",
            statusCode: 400,
            details: expect.arrayContaining([
              expect.objectContaining({ field: "email" }),
            ]),
          },
        });
      }
    });
  });

  // ─── REL-02: request-body parser errors ──────────────────────────────────────
  describe("errorHandler — body-parser errors (REL-02)", () => {
    // Shaped like body-parser's http-errors: the parser's own message, plus `status`,
    // `statusCode`, `expose`, `type` and, for parse failures, the raw request text in `body`.
    const SECRET_BODY = '{"email":"user@example.com","password":"hunter2-secret"';
    const PARSER_MESSAGE = "Unexpected end of JSON input at position 55";

    function parserError(type: string, status: number, base: Error = new Error(PARSER_MESSAGE)) {
      return Object.assign(base, {
        type,
        status,
        statusCode: status,
        expose: true,
        body: SECRET_BODY,
        limit: 512000,
        length: 600000,
      });
    }

    const req = {
      method: "POST",
      path: "/api/auth/login",
      originalUrl: "/api/auth/login?token=query-secret",
    } as Request;

    afterEach(() => {
      vi.restoreAllMocks();
    });

    function spyOnLogger() {
      return {
        warn: vi.spyOn(logger, "warn").mockImplementation(() => undefined),
        error: vi.spyOn(logger, "error").mockImplementation(() => undefined),
        info: vi.spyOn(logger, "info").mockImplementation(() => undefined),
      };
    }

    it.each([
      ["entity.parse.failed", 400, "Malformed JSON request body", new SyntaxError(PARSER_MESSAGE)],
      ["entity.too.large", 413, "Request body too large", new Error("request entity too large")],
      ["encoding.unsupported", 415, "Unsupported content encoding", new Error('unsupported content encoding "x-foo"')],
      ["charset.unsupported", 415, "Unsupported character set", new Error('unsupported charset "X-FOO"')],
      ["request.aborted", 400, "Request body was not received completely", new Error("request aborted")],
    ] as const)("maps %s to %i with a fixed message", (type, status, message, base) => {
      const res = createMockResponse();
      spyOnLogger();

      errorHandler(parserError(type, status, base), req, res, vi.fn() as NextFunction);

      expect(res.status).toHaveBeenCalledWith(status);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        error: { message, statusCode: status },
      });
      expect(res.set).not.toHaveBeenCalled();
    });

    it("never returns or logs the parser message, the raw body or the error object", () => {
      const res = createMockResponse();
      const log = spyOnLogger();

      errorHandler(
        parserError("entity.parse.failed", 400, new SyntaxError(PARSER_MESSAGE)),
        req,
        res,
        vi.fn() as NextFunction,
      );

      const responseText = JSON.stringify(vi.mocked(res.json).mock.calls);
      expect(responseText).not.toContain("hunter2-secret");
      expect(responseText).not.toContain(PARSER_MESSAGE);

      // Only safe metadata is logged: the parser type, method and path (no query string)
      expect(log.error).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(
        { parserErrorType: "entity.parse.failed", method: "POST", path: "/api/auth/login" },
        "Rejected request body",
      );
      const loggedText = JSON.stringify(log.warn.mock.calls);
      expect(loggedText).not.toContain("hunter2-secret");
      expect(loggedText).not.toContain(PARSER_MESSAGE);
      expect(loggedText).not.toContain("query-secret");
    });

    it("keeps unrecognized parser types and mismatched statuses on the generic 500 path", () => {
      spyOnLogger();

      const unknownType = createMockResponse();
      errorHandler(parserError("stream.not.readable", 500), req, unknownType, vi.fn() as NextFunction);
      expect(unknownType.status).toHaveBeenCalledWith(500);

      // A known type with a status body-parser never assigns to it is not trusted
      const mismatched = createMockResponse();
      errorHandler(parserError("entity.parse.failed", 500), req, mismatched, vi.fn() as NextFunction);
      expect(mismatched.status).toHaveBeenCalledWith(500);
    });

    it("still returns 500 for an ordinary error", () => {
      const res = createMockResponse();
      spyOnLogger();

      errorHandler(new Error("boom"), req, res, vi.fn() as NextFunction);

      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        error: expect.objectContaining({ statusCode: 500 }),
      });
    });

    it("does not change AppError handling even if the error carries a parser-like type", () => {
      const res = createMockResponse();
      spyOnLogger();
      const appError = Object.assign(new BadRequestError("Explicit"), { type: "entity.too.large" });

      errorHandler(appError, req, res, vi.fn() as NextFunction);

      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        error: { message: "Explicit", statusCode: 400 },
      });
    });
  });

  // ─── REL-03: Prisma / pg error mapping ───────────────────────────────────────
  describe("errorHandler — Prisma and pg error mapping (REL-03)", () => {
    const CLIENT_VERSION = "7.10.0";
    const UNAVAILABLE_BODY = {
      success: false,
      error: {
        message: "Database service temporarily unavailable. Please try again shortly.",
        statusCode: 503,
      },
    };
    const CONFLICT_BODY = {
      success: false,
      error: {
        message: "The request conflicted with a concurrent operation. Please try again.",
        statusCode: 409,
      },
    };

    const req = {
      method: "PATCH",
      path: "/api/workspaces/ws-1",
      originalUrl: "/api/workspaces/ws-1?token=query-secret",
    } as Request;

    function knownError(code: string, message: string, meta?: Record<string, unknown>) {
      return new Prisma.PrismaClientKnownRequestError(message, {
        code,
        clientVersion: CLIENT_VERSION,
        meta,
      });
    }

    /** Adapter metadata as @prisma/adapter-pg attaches it to a mapped driver error. */
    function adapterMeta(cause: Record<string, unknown>) {
      return { driverAdapterError: { name: "DriverAdapterError", cause } };
    }

    function spyOnLogger() {
      return {
        warn: vi.spyOn(logger, "warn").mockImplementation(() => undefined),
        error: vi.spyOn(logger, "error").mockImplementation(() => undefined),
      };
    }

    function handle(err: Error) {
      const res = createMockResponse();
      errorHandler(err, req, res, vi.fn() as NextFunction);
      return res;
    }

    function expectServiceUnavailable(res: Response) {
      expect(res.set).toHaveBeenCalledWith("Retry-After", "2");
      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json).toHaveBeenCalledWith(UNAVAILABLE_BODY);
    }

    function expectGenericServerError(res: Response) {
      expect(res.set).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        error: expect.objectContaining({ statusCode: 500 }),
      });
    }

    afterEach(() => {
      vi.restoreAllMocks();
    });

    // pg (client.js) and pg-pool (index.js) throw plain Errors with no code; the adapter
    // rethrows them unconverted.
    const PG_CONNECTION_MESSAGES = [
      "Connection terminated unexpectedly",
      "Connection terminated",
      "Connection terminated due to connection timeout",
      "timeout exceeded when trying to connect",
    ];

    it.each(PG_CONNECTION_MESSAGES)("classifies the pg/pg-pool error %j as transient", (message) => {
      expect(isDatabaseConnectionError(new Error(message))).toBe(true);
    });

    it.each(PG_CONNECTION_MESSAGES)("maps the pg/pg-pool error %j to 503 with Retry-After", (message) => {
      spyOnLogger();

      expectServiceUnavailable(handle(new Error(message)));
    });

    it("maps pg-pool's connection-timeout error carrying a cause to 503", () => {
      spyOnLogger();
      const err = new Error("Connection terminated due to connection timeout", {
        cause: new Error("Connection terminated unexpectedly"),
      });

      expectServiceUnavailable(handle(err));
    });

    it("maps P2037 (too many database connections) to 503 with Retry-After", () => {
      spyOnLogger();
      const err = knownError(
        "P2037",
        "Too many database connections opened",
        adapterMeta({ kind: "TooManyConnections", cause: "sorry, too many clients already" }),
      );

      expect(isDatabaseConnectionError(err)).toBe(true);
      expectServiceUnavailable(handle(err));
    });

    it("maps P2028 transaction-start timeout to 503 with Retry-After", () => {
      spyOnLogger();
      const err = knownError(
        "P2028",
        "Transaction API error: Unable to start a transaction in the given time.",
      );

      expect(isDatabaseConnectionError(err)).toBe(true);
      expectServiceUnavailable(handle(err));
    });

    it.each([
      "Transaction API error: A query cannot be executed on an expired transaction. The timeout for this transaction was 10000 ms, however 10012 ms passed since the start of the transaction.",
      "Transaction API error: A commit cannot be executed on an expired transaction. The timeout for this transaction was 5000 ms, however 15634 ms passed since the start of the transaction. Consider increasing the interactive transaction timeout or doing less work in the transaction.",
    ])("maps an expired transaction (rolled back, safe to retry) to 503: %s", (message) => {
      spyOnLogger();
      const err = knownError("P2028", message);

      expect(isDatabaseConnectionError(err)).toBe(true);
      expectServiceUnavailable(handle(err));
    });

    it.each([
      "Transaction API error: Transaction already closed: A query cannot be executed on a committed transaction.",
      "Transaction API error: Transaction already closed: A commit cannot be executed on a transaction that was rolled back.",
    ])("keeps other P2028 errors on the generic 500 path: %s", (message) => {
      spyOnLogger();
      const err = knownError("P2028", message);

      expect(isDatabaseConnectionError(err)).toBe(false);
      expectGenericServerError(handle(err));
    });

    it("maps P2034 (deadlock / serialization failure) to 409 with the exact body", () => {
      spyOnLogger();
      const err = knownError(
        "P2034",
        "Transaction failed due to a write conflict or a deadlock. Please retry your transaction",
        adapterMeta({ kind: "TransactionWriteConflict" }),
      );

      const res = handle(err);

      expect(res.status).toHaveBeenCalledWith(409);
      expect(res.json).toHaveBeenCalledWith(CONFLICT_BODY);
      expect(res.set).not.toHaveBeenCalled();
    });

    it("logs only safe metadata for P2034, never the error object", () => {
      const log = spyOnLogger();
      const err = knownError(
        "P2034",
        "Transaction failed due to a write conflict or a deadlock. Please retry your transaction",
        adapterMeta({ kind: "TransactionWriteConflict" }),
      );

      handle(err);

      expect(log.error).not.toHaveBeenCalled();
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn).toHaveBeenCalledWith(
        { errorCode: "P2034", method: "PATCH", path: "/api/workspaces/ws-1" },
        "Concurrent operation conflict",
      );
      const [logged] = log.warn.mock.calls[0]!;
      expect(logged).not.toBe(err);
      expect(Object.values(logged as object)).not.toContain(err);
      const loggedText = JSON.stringify(log.warn.mock.calls);
      expect(loggedText).not.toContain("write conflict");
      expect(loggedText).not.toContain("TransactionWriteConflict");
      expect(loggedText).not.toContain("query-secret");
    });

    it("does not treat a non-Prisma error that merely carries code P2034 as a conflict", () => {
      spyOnLogger();
      const lookalike = Object.assign(new Error("not a prisma error"), { code: "P2034" });

      expectGenericServerError(handle(lookalike));
    });

    it.each([
      ["P2025", "An operation failed because it depends on one or more records that were required but not found.", undefined],
      [
        "P2002",
        "Unique constraint failed on the fields: (`email`)",
        adapterMeta({
          kind: "UniqueConstraintViolation",
          constraint: { fields: ["email"] },
          originalCode: "23505",
        }),
      ],
      [
        "P2003",
        "Foreign key constraint violated on the fields: (`folderId`)",
        adapterMeta({
          kind: "ForeignKeyConstraintViolation",
          constraint: { fields: ["folderId"] },
          originalCode: "23503",
        }),
      ],
    ] as const)("keeps %s on the generic 500 path (no global mapping)", (code, message, meta) => {
      const log = spyOnLogger();
      const err = knownError(code, message, meta);

      expect(isDatabaseConnectionError(err)).toBe(false);
      expectGenericServerError(handle(err));
      expect(log.error).toHaveBeenCalledWith({ err }, "UNHANDLED ERROR");
    });

    it("keeps PrismaClientValidationError on the generic 500 path", () => {
      spyOnLogger();
      const err = new Prisma.PrismaClientValidationError("Argument `name` is missing.", {
        clientVersion: CLIENT_VERSION,
      });

      expect(isDatabaseConnectionError(err)).toBe(false);
      expectGenericServerError(handle(err));
    });

    it("preserves the permanent authentication exclusions alongside the new message checks", () => {
      spyOnLogger();

      // P1000 and P1010 remain permanent
      const p1000 = knownError("P1000", "Authentication failed against database server");
      expect(isDatabaseConnectionError(p1000)).toBe(false);
      expectGenericServerError(handle(p1000));
      expect(isDatabaseConnectionError({ code: "P1010" })).toBe(false);

      // A credential failure is never 503, even if its text also mentions a terminated connection
      expect(
        isDatabaseConnectionError(
          new Error("password authentication failed for user 'neondb_owner'; Connection terminated"),
        ),
      ).toBe(false);
    });
  });
});

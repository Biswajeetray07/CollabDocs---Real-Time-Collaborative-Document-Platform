import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { AppError, TooManyRequestsError } from "../errors/app.error.js";
import { Prisma } from "../generated/prisma/client.js";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

/**
 * Identifies whether an incoming error stems from transient database connectivity
 * or infrastructure failure (suitable for 503 Service Unavailable / retry).
 *
 * Explicitly EXCLUDES permanent failures such as:
 * - P1000 / 28P01: Invalid credentials / authentication failure
 * - P1003 / 3D000: Database does not exist
 * - P1010 / 28000: Database access denied
 * - Schema, syntax, constraint, or application logic errors
 */
export function isDatabaseConnectionError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false;

  const anyErr = err as Record<string, any>;

  // 1. Prisma known request codes: Transient connectivity only
  // NOTE: P1000 ("Authentication failed against database server") is deliberately excluded as it is permanent
  const transientPrismaCodes = new Set([
    "P1001", // Can't reach database server
    "P1002", // Database server timed out
    "P1008", // Operations timed out
    "P1011", // Error opening TLS connection (transient network TLS handshake drop)
    "P1017", // Server has closed the connection
    "P2037", // Too many database connections opened (adapter kind TooManyConnections, SQLSTATE 53300)
  ]);

  if (typeof anyErr.code === "string" && transientPrismaCodes.has(anyErr.code)) {
    return true;
  }

  // REL-03: P2028 is shared by several transaction API errors. Two are transient:
  // - the transaction-start timeout (no pooled connection became available within maxWait);
  // - an expired transaction ("A query/commit cannot be executed on an expired transaction"):
  //   the database answered too slowly for the transaction timeout, typically while a
  //   suspended Neon compute wakes up. Prisma rolls an expired transaction back, so nothing
  //   was written and the request is safe to retry.
  // Others, such as "Transaction already closed" (a committed or rolled-back transaction used
  // again: a bug), keep the generic path.
  if (
    anyErr.code === "P2028" &&
    typeof anyErr.message === "string" &&
    (anyErr.message.includes("Unable to start a transaction in the given time") ||
      anyErr.message.includes("expired transaction"))
  ) {
    return true;
  }

  // 2. Prisma 7 DriverAdapterError inspection (e.g. nested in P2039 or directly on error)
  // In Prisma 7, adapter errors are in `meta.driverAdapterError` or `cause`
  const driverAdapterError = anyErr.meta?.driverAdapterError || anyErr.cause;
  const adapterCause = driverAdapterError?.cause || driverAdapterError;

  if (adapterCause && typeof adapterCause === "object") {
    const kind = adapterCause.kind;
    const pgCode = adapterCause.code;

    // Transient adapter kinds from @prisma/adapter-pg / driver-adapter-utils
    if (
      kind === "ConnectionClosed" ||
      kind === "SocketTimeout" ||
      kind === "DatabaseNotReachable" ||
      kind === "TlsConnectionError"
    ) {
      return true;
    }

    // Postgres SQLSTATE error codes:
    // Class 08 — Connection Exception (e.g. 08000, 08003, 08006, 08001, 08004, 08P01 protocol violation / timeout)
    // Class 57 — Operator Intervention (e.g. 57P01 admin shutdown, 57P02 crash shutdown, 57P03 cannot connect now)
    // NOTE: Class 28 (Invalid Authorization Specification, e.g. 28P01 password failed) is EXCLUDED.
    if (typeof pgCode === "string") {
      if (pgCode.startsWith("08") || pgCode.startsWith("57")) {
        return true;
      }
    }
  }

  // 3. Direct Node/pg socket and system network errors
  const directCode = anyErr.code;
  if (typeof directCode === "string") {
    if (
      ["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EPIPE", "EHOSTUNREACH"].includes(
        directCode,
      )
    ) {
      return true;
    }
    if (directCode.startsWith("08") || directCode.startsWith("57")) {
      return true;
    }
  }

  // 4. Fallback message checks for severed connections
  // Must exclude explicit permanent credential/auth failure messages.
  // REL-03: @prisma/adapter-pg rethrows plain pg / pg-pool Errors (no code) unconverted:
  //   pg:      "Connection terminated unexpectedly", "Connection terminated"
  //   pg-pool: "Connection terminated due to connection timeout",
  //            "timeout exceeded when trying to connect" (no pooled connection within
  //            connectionTimeoutMillis; the adapter-mode equivalent of P2024)
  const msg = typeof anyErr.message === "string" ? anyErr.message.toLowerCase() : "";
  if (
    !msg.includes("password authentication failed") &&
    !msg.includes("credentials are not valid") &&
    !msg.includes("database access denied")
  ) {
    if (
      msg.includes("server has closed the connection") ||
      msg.includes("connectionclosed") ||
      msg.includes("authentication timed out") || // Neon PgBouncer compute wake timeout (08P01)
      msg.includes("can't reach database server") ||
      msg.includes("connection terminated") ||
      msg.includes("timeout exceeded when trying to connect")
    ) {
      return true;
    }
  }

  return false;
}

/**
 * REL-02: request-body parser failures (express.json / body-parser `http-errors`), mapped by
 * their `type` to a fixed status and a fixed, safe message. Parser errors carry the parser's
 * own message and, for parse failures, the raw request text in `body` (which can include
 * credentials), so neither is ever returned or logged. Only these explicitly recognized types
 * are handled; any other body-parser error keeps the generic behavior.
 */
const BODY_PARSER_ERRORS: Readonly<Record<string, { statusCode: number; message: string }>> = {
  "entity.parse.failed": { statusCode: 400, message: "Malformed JSON request body" },
  "entity.too.large": { statusCode: 413, message: "Request body too large" },
  "encoding.unsupported": { statusCode: 415, message: "Unsupported content encoding" },
  "charset.unsupported": { statusCode: 415, message: "Unsupported character set" },
  "request.aborted": { statusCode: 400, message: "Request body was not received completely" },
};

/**
 * Returns the parser error type and its mapping when `err` is a recognized body-parser error:
 * a known `type` whose `status` matches the status body-parser assigns to that type.
 */
function matchBodyParserError(
  err: unknown,
): { type: string; statusCode: number; message: string } | null {
  if (!err || typeof err !== "object") return null;

  const { type, status } = err as { type?: unknown; status?: unknown };
  if (typeof type !== "string" || !Object.hasOwn(BODY_PARSER_ERRORS, type)) return null;

  const mapping = BODY_PARSER_ERRORS[type]!;
  if (status !== mapping.statusCode) return null;

  return { type, ...mapping };
}

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction,
): void => {
  // Case 1: Known operational AppError (BadRequestError, UnauthorizedError, ConflictError, etc.)
  if (err instanceof AppError) {
    // SEC-01: tell rate-limited clients when they may retry
    if (err instanceof TooManyRequestsError) {
      res.set("Retry-After", String(err.retryAfterSeconds));
    }
    res.status(err.statusCode).json({
      success: false,
      error: {
        message: err.message,
        statusCode: err.statusCode,
      },
    });
    return;
  }

  // Case 2: Zod request validation error (invalid body, query, or params)
  if (err instanceof ZodError) {
    const formattedErrors = err.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));

    res.status(400).json({
      success: false,
      error: {
        message: "Validation failed",
        statusCode: 400,
        details: formattedErrors,
      },
    });
    return;
  }

  // Case 2b: Request-body parser failures (REL-02): fixed status and message, safe metadata only
  const bodyParserError = matchBodyParserError(err);
  if (bodyParserError) {
    logger.warn(
      {
        parserErrorType: bodyParserError.type,
        method: req.method,
        path: req.path,
      },
      "Rejected request body",
    );

    res.status(bodyParserError.statusCode).json({
      success: false,
      error: {
        message: bodyParserError.message,
        statusCode: bodyParserError.statusCode,
      },
    });
    return;
  }

  // Case 3: Transient Database Connection / Infrastructure Outages (503 Service Unavailable)
  if (isDatabaseConnectionError(err)) {
    const anyErr = err as Record<string, any>;
    logger.error(
      {
        errorCode: anyErr.code || anyErr.cause?.code,
        errorKind: anyErr.cause?.kind,
        message: anyErr.message,
        path: req.originalUrl,
        method: req.method,
      },
      "Database infrastructure connectivity error",
    );

    res.set("Retry-After", "2");
    res.status(503).json({
      success: false,
      error: {
        message: "Database service temporarily unavailable. Please try again shortly.",
        statusCode: 503,
      },
    });
    return;
  }

  // Case 3b: P2034 concurrency conflict (REL-03). @prisma/adapter-pg maps PostgreSQL deadlock
  // (40P01) and serialization failure (40001) to TransactionWriteConflict / P2034. The request
  // can safely be retried. Only safe metadata is logged, never the error object.
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2034") {
    logger.warn(
      {
        errorCode: err.code,
        method: req.method,
        path: req.path,
      },
      "Concurrent operation conflict",
    );

    res.status(409).json({
      success: false,
      error: {
        message: "The request conflicted with a concurrent operation. Please try again.",
        statusCode: 409,
      },
    });
    return;
  }

  // Case 4: Unknown / Programmer Error (Bugs, Syntax Errors)
  logger.error({ err }, "UNHANDLED ERROR");

  res.status(500).json({
    success: false,
    error: {
      message:
        env.NODE_ENV === "production"
          ? "Internal server error"
          : err.message || "Internal server error",
      statusCode: 500,
    },
  });
};

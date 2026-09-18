import type { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { AppError } from "../errors/app.error.js";
import { env } from "../config/env.js";
import {logger} from "../lib/logger.js";

export const errorHandler = (
  err: Error,
  req: Request,
  res: Response,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  next: NextFunction
): void => {
  // Case 1: Known operational AppError (BadRequestError, ConflictError, etc.)
  if (err instanceof AppError) {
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

  // Case 3: Unknown / Programmer Error (Bugs, Syntax Errors, DB connection losses)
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

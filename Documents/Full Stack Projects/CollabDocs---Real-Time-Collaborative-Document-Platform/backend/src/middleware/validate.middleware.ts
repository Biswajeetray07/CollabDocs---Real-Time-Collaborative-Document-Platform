import type { Request, Response, NextFunction } from "express";
import type { z } from "zod";

/**
 * Generic request body validation middleware using Zod schemas.
 *
 * 1. Validates and transforms the incoming request body using schema.parseAsync().
 * 2. Overwrites req.body with the sanitized/transformed data (e.g. trimmed, lowercased).
 * 3. Catches any ZodError and forwards it to next(error), which is handled
 *    by our centralized errorHandler (HTTP 400 with formatted field errors).
 */
export const validate =
  (schema: z.ZodType) =>
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      req.body = await schema.parseAsync(req.body);
      next();
    } catch (error) {
      next(error);
    }
  };

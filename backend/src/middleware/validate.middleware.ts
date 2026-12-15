import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { z } from "zod";

/**
 * Strongly-typed Response helper for handlers consuming validated inputs from res.locals.
 * Enables fully inferred Zod output types on res.locals without any type assertions.
 */
export type ValidatedResponse<
  TLocals extends {
    params?: unknown;
    query?: unknown;
    body?: unknown;
  },
  ResBody = unknown,
> = Response<ResBody, TLocals>;

/**
 * Generic request body validation middleware using Zod schemas.
 *
 * 1. Validates and transforms the incoming request body using schema.parseAsync().
 * 2. Stores the strongly-typed validated body on res.locals.body.
 * 3. Keeps req.body synchronized for backward compatibility.
 * 4. Catches any ZodError and forwards it to next(error).
 */
export const validate =
  <B = unknown>(schema: z.ZodType<B>): RequestHandler =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        const parsed = await schema.parseAsync(req.body);
        res.locals.body = parsed;
        req.body = parsed;
        next();
      } catch (error) {
        next(error);
      }
    };

/**
 * Generic route params validation middleware using Zod schemas.
 *
 * 1. Validates and coerces route parameters using schema.parseAsync().
 * 2. Stores the strongly-typed validated params on res.locals.params.
 * 3. Leaves raw req.params untouched as raw Express strings.
 */
export const validateParams =
  <P = Record<string, unknown>>(schema: z.ZodType<P>): RequestHandler =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        res.locals.params = await schema.parseAsync(req.params);
        next();
      } catch (error) {
        next(error);
      }
    };

/**
 * Generic query parameters validation middleware using Zod schemas.
 *
 * 1. Validates and coerces query parameters using schema.parseAsync().
 * 2. Stores the strongly-typed validated query on res.locals.query.
 * 3. Leaves raw req.query untouched as raw Express query strings.
 */
export const validateQuery =
  <Q = Record<string, unknown>>(schema: z.ZodType<Q>): RequestHandler =>
    async (req: Request, res: Response, next: NextFunction): Promise<void> => {
      try {
        res.locals.query = await schema.parseAsync(req.query);
        next();
      } catch (error) {
        next(error);
      }
    };





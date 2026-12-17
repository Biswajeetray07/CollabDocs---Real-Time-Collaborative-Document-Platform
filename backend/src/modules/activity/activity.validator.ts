import { z } from "zod";
import { BadRequestError } from "../../errors/app.error.js";
import { decodeTimestampIdCursor } from "../../lib/pagination-cursor.js";

export const DEFAULT_ACTIVITY_LIMIT = 20;
export const MAX_ACTIVITY_LIMIT = 50;

/**
 * GET /api/workspaces/:workspaceId/activity. `cursor` is the previous page's `nextCursor`;
 * a malformed one is a 400 "Invalid pagination cursor" before the service runs (same rule as
 * comments). Unrelated query parameters are ignored.
 */
export const listActivityQuerySchema = z.object({
  limit: z.coerce
    .number({ message: "Limit must be a valid number" })
    .int("Limit must be an integer")
    .min(1, "Limit must be at least 1")
    .max(MAX_ACTIVITY_LIMIT, `Limit cannot exceed ${MAX_ACTIVITY_LIMIT}`)
    .default(DEFAULT_ACTIVITY_LIMIT),
  cursor: z
    .unknown()
    .optional()
    .transform((val): string | undefined => {
      if (val === undefined) return undefined;
      // Repeated `cursor` keys arrive as an array
      if (typeof val !== "string") {
        throw new BadRequestError("Invalid pagination cursor");
      }
      decodeTimestampIdCursor(val);
      return val;
    }),
});

export type ListActivityQueryInput = z.infer<typeof listActivityQuerySchema>;

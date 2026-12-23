import { z } from "zod";

export const MIN_SEARCH_QUERY_LENGTH = 2;
export const MAX_SEARCH_QUERY_LENGTH = 100;
export const DEFAULT_SEARCH_LIMIT = 20;
export const MAX_SEARCH_LIMIT = 50;

/**
 * GET /api/search and GET /api/workspaces/:workspaceId/search.
 * `limit` applies to documents and to folders separately. `in`: "all" (default) matches names
 * and document text; "name" matches names only (the search bars). Unrelated query parameters
 * are ignored, not rejected.
 */
export const searchQuerySchema = z.object({
  q: z
    .string("Search query is required")
    .trim()
    .min(MIN_SEARCH_QUERY_LENGTH, `Search query must be at least ${MIN_SEARCH_QUERY_LENGTH} characters long`)
    .max(MAX_SEARCH_QUERY_LENGTH, `Search query cannot exceed ${MAX_SEARCH_QUERY_LENGTH} characters`),
  limit: z.coerce
    .number({ message: "Limit must be a valid number" })
    .int("Limit must be an integer")
    .min(1, "Limit must be at least 1")
    .max(MAX_SEARCH_LIMIT, `Limit cannot exceed ${MAX_SEARCH_LIMIT}`)
    .default(DEFAULT_SEARCH_LIMIT),
  in: z.enum(["all", "name"], { message: 'in must be "all" or "name"' }).default("all"),
});

export type SearchQueryInput = z.infer<typeof searchQuerySchema>;

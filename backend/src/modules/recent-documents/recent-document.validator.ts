import { z } from "zod";

export const DEFAULT_RECENT_DOCUMENTS_LIMIT = 20;
export const MAX_RECENT_DOCUMENTS_LIMIT = 50;

/** GET /api/documents/recent. Unrelated query parameters are ignored, not rejected. */
export const listRecentDocumentsQuerySchema = z.object({
  limit: z.coerce
    .number({ message: "Limit must be a valid number" })
    .int("Limit must be an integer")
    .min(1, "Limit must be at least 1")
    .max(MAX_RECENT_DOCUMENTS_LIMIT, `Limit cannot exceed ${MAX_RECENT_DOCUMENTS_LIMIT}`)
    .default(DEFAULT_RECENT_DOCUMENTS_LIMIT),
});

export type ListRecentDocumentsQueryInput = z.infer<typeof listRecentDocumentsQuerySchema>;

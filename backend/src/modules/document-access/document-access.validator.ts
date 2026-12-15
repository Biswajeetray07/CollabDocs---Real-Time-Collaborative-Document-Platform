import { z } from "zod";

/**
 * Validates request payload for setting or updating a user's document-level access.
 * Only accepts explicit document roles: VIEWER, COMMENTER, or EDITOR.
 */
export const setDocumentAccessSchema = z.object({
  role: z.enum(["VIEWER", "COMMENTER", "EDITOR"]),
}).strict();

export type SetDocumentAccessInput = z.infer<typeof setDocumentAccessSchema>;
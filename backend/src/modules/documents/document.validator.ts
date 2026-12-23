import { z } from "zod";
import { DocumentType } from "../../generated/prisma/client.js";

/**
 * Validates request payload for creating a new document.
 */
export const createDocumentSchema = z.object({
  name: z
    .string("Document name is required")
    .trim()
    .min(1, "Document name cannot be empty")
    .max(100, "Document name cannot exceed 100 characters"),
  folderId: z
    .string()
    .uuid("Invalid folder ID format")
    .nullable()
    .optional(),
  /** Omitted: a blank document. It cannot be changed later (rename and move reject it). */
  type: z.enum(DocumentType, "Invalid document type").optional(),
}).strict();

export type CreateDocumentInput = z.infer<typeof createDocumentSchema>;

/**
 * Validates request payload for updating/renaming a document.
 */
export const updateDocumentSchema = z.object({
  name: z
    .string("Document name is required")
    .trim()
    .min(1, "Document name cannot be empty")
    .max(100, "Document name cannot exceed 100 characters"),
}).strict();

export type UpdateDocumentInput = z.infer<typeof updateDocumentSchema>;

/**
 * Validates request payload for moving a document to another folder or to workspace root.
 */
export const moveDocumentSchema = z.object({
  folderId: z
    .string("folderId is required (pass null for root)")
    .uuid("Invalid folder ID format")
    .nullable(),
}).strict();

export type MoveDocumentInput = z.infer<typeof moveDocumentSchema>;

const FOLDER_FILTER_MESSAGE = 'folderId must be "root" or a valid folder ID';
const folderIdFormat = z.string().uuid();

/**
 * API-02: validates query parameters for listing workspace documents.
 * GET /api/workspaces/:workspaceId/documents
 * - folderId omitted: all documents in the workspace.
 * - folderId=root: root-level documents only (the controller maps it to null).
 * - folderId=<UUID>: documents directly in that folder.
 * Anything else (including "null", "", other casings and repeated keys, which arrive as an
 * array) is rejected. Unrelated query parameters are ignored, not rejected.
 */
export const listDocumentsQuerySchema = z.object({
  folderId: z
    .string(FOLDER_FILTER_MESSAGE)
    .refine(
      (value) => value === "root" || folderIdFormat.safeParse(value).success,
      FOLDER_FILTER_MESSAGE,
    )
    .optional(),
});

export type ListDocumentsQueryInput = z.infer<typeof listDocumentsQuerySchema>;

/**
 * Validates query parameters for listing documents shared with the authenticated user.
 * GET /api/documents/shared-with-me
 */
export const listSharedWithMeQuerySchema = z.object({
  page: z.coerce
    .number({ message: "Page must be a valid number" })
    .int("Page must be an integer")
    .min(1, "Page must be at least 1")
    .default(1),
  limit: z.coerce
    .number({ message: "Limit must be a valid number" })
    .int("Limit must be an integer")
    .min(1, "Limit must be at least 1")
    .max(100, "Limit cannot exceed 100")
    .default(20),
  search: z
    .string()
    .trim()
    .transform((val) => (val.length > 0 ? val : undefined))
    .optional(),
  sortBy: z
    .enum(["sharedAt", "updatedAt"], {
      message: "SortBy must be either 'sharedAt' or 'updatedAt'",
    })
    .default("sharedAt"),
  sortOrder: z
    .enum(["asc", "desc"], {
      message: "SortOrder must be either 'asc' or 'desc'",
    })
    .default("desc"),
});


export type ListSharedWithMeQueryInput = z.infer<
  typeof listSharedWithMeQuerySchema
>;
export type SharedWithMeQueryInput = ListSharedWithMeQueryInput;

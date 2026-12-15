import { z } from "zod";

/**
 * Validates request payload for creating a new folder.
 */
export const createFolderSchema = z.object({
  name: z
    .string("Folder name is required")
    .trim()
    .min(1, "Folder name cannot be empty")
    .max(100, "Folder name cannot exceed 100 characters"),
  parentFolderId: z
    .string()
    .uuid("Invalid parent folder ID format")
    .nullable()
    .optional(),
}).strict();

export type CreateFolderInput = z.infer<typeof createFolderSchema>;

/**
 * Validates request payload for updating/renaming a folder.
 */
export const updateFolderSchema = z.object({
  name: z
    .string("Folder name is required")
    .trim()
    .min(1, "Folder name cannot be empty")
    .max(100, "Folder name cannot exceed 100 characters"),
}).strict();

export type UpdateFolderInput = z.infer<typeof updateFolderSchema>;

/**
 * Validates request payload for moving a folder to another parent or to workspace root.
 */
export const moveFolderSchema = z.object({
  parentFolderId: z
    .string("parentFolderId is required (pass null for root)")
    .uuid("Invalid parent folder ID format")
    .nullable(),
}).strict();

export type MoveFolderInput = z.infer<typeof moveFolderSchema>;

const PARENT_FOLDER_FILTER_MESSAGE =
  'parentFolderId must be "root" or a valid folder ID';
const folderIdFormat = z.string().uuid();

/**
 * API-02: validates query parameters for listing folders.
 * GET /api/workspaces/:workspaceId/folders
 * - parentFolderId omitted: all folders in the workspace.
 * - parentFolderId=root: root-level folders only (the controller maps it to null).
 * - parentFolderId=<UUID>: direct children of that folder.
 * Anything else (including "null", "", other casings and repeated keys, which arrive as an
 * array) is rejected. Unrelated query parameters are ignored, not rejected.
 */
export const listFoldersQuerySchema = z.object({
  parentFolderId: z
    .string(PARENT_FOLDER_FILTER_MESSAGE)
    .refine(
      (value) => value === "root" || folderIdFormat.safeParse(value).success,
      PARENT_FOLDER_FILTER_MESSAGE,
    )
    .optional(),
});

export type ListFoldersQueryInput = z.infer<typeof listFoldersQuerySchema>;

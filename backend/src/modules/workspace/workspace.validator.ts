import { z } from "zod";

/**
 * Validation schema for creating a new workspace.
 * POST /api/workspaces
 */
export const createWorkspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Workspace name is required")
    .max(100, "Workspace name cannot exceed 100 characters"),
});

export type CreateWorkspaceInput = z.infer<typeof createWorkspaceSchema>;

/**
 * Validation schema for renaming/updating a workspace.
 * PATCH /api/wo
 * rkspaces/:id
 */
export const updateWorkspaceSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Workspace name is required")
    .max(100, "Workspace name cannot exceed 100 characters"),
});

export type UpdateWorkspaceInput = z.infer<typeof updateWorkspaceSchema>;

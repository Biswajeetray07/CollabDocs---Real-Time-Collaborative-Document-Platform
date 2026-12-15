import { z } from "zod";
import { WorkspaceRole } from "../../generated/prisma/client.js";

/**
 * Validation schema for changing a member's role.
 * PATCH /api/workspaces/:workspaceId/members/:userId
 *
 * Validates structural shape only.
 * Checks that the role string matches an existing WorkspaceRole.
 *
 * NOTE: Structural validity != Authorization.
 * A payload like { "role": "ADMIN" } is structurally valid, but whether the
 * actor is permitted to assign "ADMIN" is evaluated by the MembershipService.
 */
export const changeRoleSchema = z.object({
  role: z.nativeEnum(WorkspaceRole, {
    message: "Role must be one of: OWNER, ADMIN, EDITOR, VIEWER",
  }),
});

export type ChangeRoleInput = z.infer<typeof changeRoleSchema>;

/**
 * Validation schema for transferring workspace ownership.
 * POST /api/workspaces/:workspaceId/transfer-ownership
 *
 * Ensures the target recipient's user ID is structurally a valid UUID.
 */
export const transferOwnershipSchema = z.object({
  userId: z
    .string()
    .uuid("Target user ID must be a valid UUID"),
});

export type TransferOwnershipInput = z.infer<typeof transferOwnershipSchema>;

import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate } from "../../middleware/validate.middleware.js";
import { membershipController } from "./membership.controller.js";
import { changeRoleSchema, transferOwnershipSchema } from "./membership.validator.js";

const router = Router();

// All membership endpoints strictly require an authenticated user
router.use(authenticate);

// 1. GET /api/workspaces/:workspaceId/members — List all members of a workspace
router.get("/:workspaceId/members", membershipController.list);

// 2. PATCH /api/workspaces/:workspaceId/members/:userId — Change an existing member's role
router.patch("/:workspaceId/members/:userId", validate(changeRoleSchema), membershipController.changeRole);

// 3. DELETE /api/workspaces/:workspaceId/members/:userId — Remove a member (kick)
router.delete("/:workspaceId/members/:userId", membershipController.remove);

// 4. POST /api/workspaces/:workspaceId/transfer-ownership — Transfer workspace ownership
router.post("/:workspaceId/transfer-ownership", validate(transferOwnershipSchema), membershipController.transferOwnership);

// 5. DELETE /api/workspaces/:workspaceId/membership — Voluntarily leave the workspace
router.delete("/:workspaceId/membership", membershipController.leave);

export const membershipRouter = router;
export default router;

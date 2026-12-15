import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate } from "../../middleware/validate.middleware.js";
import { workspaceController } from "./workspace.controller.js";
import { createWorkspaceSchema, updateWorkspaceSchema } from "./workspace.validator.js";

const router = Router();

// All workspace endpoints require an authenticated user
router.use(authenticate);

// POST /api/workspaces — Create a new workspace (creator becomes OWNER)
router.post("/", validate(createWorkspaceSchema), workspaceController.create);

// GET /api/workspaces — List all workspaces the user belongs to
router.get("/", workspaceController.list);

// GET /api/workspaces/:id — Get details of a specific workspace
router.get("/:id", workspaceController.getById);

// PATCH /api/workspaces/:id — Rename a workspace (restricted to OWNER or ADMIN)
router.patch(
  "/:id",
  validate(updateWorkspaceSchema),
  workspaceController.update,
);

// DELETE /api/workspaces/:id — Delete a workspace (restricted strictly to OWNER)
router.delete("/:id", workspaceController.delete);

export const workspaceRouter = router;
export default router;

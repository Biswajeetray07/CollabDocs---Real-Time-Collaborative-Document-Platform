import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validateQuery } from "../../middleware/validate.middleware.js";
import { activityController } from "./activity.controller.js";
import { listActivityQuerySchema } from "./activity.validator.js";

// Mounted at /api/workspaces
const router = Router();

// GET /api/workspaces/:workspaceId/activity — the workspace's activity feed (members only)
router.get(
  "/:workspaceId/activity",
  authenticate,
  validateQuery(listActivityQuerySchema),
  activityController.list,
);

export const activityRouter = router;

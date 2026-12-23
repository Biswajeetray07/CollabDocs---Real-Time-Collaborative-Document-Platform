import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validateQuery } from "../../middleware/validate.middleware.js";
import { searchController } from "./search.controller.js";
import { searchUserLimit } from "./search.rate-limits.js";
import { searchQuerySchema } from "./search.validator.js";

// Mounted at /api/search
const globalRouter = Router();

// GET /api/search?q= — search all of the current user's workspaces
globalRouter.get(
  "/",
  authenticate,
  searchUserLimit,
  validateQuery(searchQuerySchema),
  searchController.searchAll,
);

export const searchRouter = globalRouter;

// Mounted at /api/workspaces
const workspaceRouter = Router();

// GET /api/workspaces/:workspaceId/search?q= — search one workspace (members only)
workspaceRouter.get(
  "/:workspaceId/search",
  authenticate,
  searchUserLimit,
  validateQuery(searchQuerySchema),
  searchController.searchWorkspace,
);

export const workspaceSearchRouter = workspaceRouter;

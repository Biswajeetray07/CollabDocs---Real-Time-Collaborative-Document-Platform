import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate, validateQuery } from "../../middleware/validate.middleware.js";
import { folderController } from "./folder.controller.js";
import {
  createFolderSchema,
  updateFolderSchema,
  moveFolderSchema,
  listFoldersQuerySchema,
} from "./folder.validator.js";

const router = Router();

// All folder endpoints strictly require an authenticated user
router.use(authenticate);

// 1. POST /api/workspaces/:workspaceId/folders — Create a new folder
router.post(
  "/:workspaceId/folders",
  validate(createFolderSchema),
  folderController.create,
);

// 2. GET /api/workspaces/:workspaceId/folders — List folders in workspace
router.get(
  "/:workspaceId/folders",
  validateQuery(listFoldersQuerySchema),
  folderController.list,
);

// 3. GET /api/workspaces/:workspaceId/folders/:folderId — Get folder details
router.get("/:workspaceId/folders/:folderId", folderController.getById);

// 4. PATCH /api/workspaces/:workspaceId/folders/:folderId — Rename a folder
router.patch(
  "/:workspaceId/folders/:folderId",
  validate(updateFolderSchema),
  folderController.rename,
);

// 5. PATCH /api/workspaces/:workspaceId/folders/:folderId/move — Move a folder
router.patch(
  "/:workspaceId/folders/:folderId/move",
  validate(moveFolderSchema),
  folderController.move,
);

// 6. DELETE /api/workspaces/:workspaceId/folders/:folderId — Delete a folder
router.delete("/:workspaceId/folders/:folderId", folderController.delete);

export const folderRouter = router;
export default router;

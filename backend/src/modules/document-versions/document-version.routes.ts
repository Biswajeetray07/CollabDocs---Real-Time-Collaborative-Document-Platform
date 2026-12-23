import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import {
  validate,
  validateParams,
  validateQuery,
} from "../../middleware/validate.middleware.js";
import { documentVersionController } from "./document-version.controller.js";
import {
  createVersionSchema,
  restoreVersionSchema,
  versionNumberParamSchema,
  listVersionsQuerySchema,
  documentIdParamSchema,
} from "./document-version.validator.js";
import {
  deleteVersionUserLimit,
  restoreVersionUserLimit,
  saveVersionUserLimit,
} from "./document-version.rate-limits.js";

const router = Router();

// All document version endpoints strictly require an authenticated user
router.use(authenticate);

// 1. POST /api/documents/:documentId/versions — Create an explicit version checkpoint
router.post(
  "/:documentId/versions",
  saveVersionUserLimit,
  validateParams(documentIdParamSchema),
  validate(createVersionSchema),
  documentVersionController.createVersion,
);

// 2. GET /api/documents/:documentId/versions — List version history metadata summaries
router.get(
  "/:documentId/versions",
  validateParams(documentIdParamSchema),
  validateQuery(listVersionsQuerySchema),
  documentVersionController.listVersions,
);

// 3. GET /api/documents/:documentId/versions/:versionNumber — Get specific version snapshot with content
router.get(
  "/:documentId/versions/:versionNumber",
  validateParams(versionNumberParamSchema),
  documentVersionController.getVersion,
);

// 4. POST /api/documents/:documentId/versions/:versionNumber/restore — Restore a historical version
router.post(
  "/:documentId/versions/:versionNumber/restore",
  restoreVersionUserLimit,
  validateParams(versionNumberParamSchema),
  validate(restoreVersionSchema),
  documentVersionController.restoreVersion,
);

// 5. DELETE /api/documents/:documentId/versions/:versionNumber — Delete one version (owners and admins)
router.delete(
  "/:documentId/versions/:versionNumber",
  deleteVersionUserLimit,
  validateParams(versionNumberParamSchema),
  documentVersionController.deleteVersion,
);

export const documentVersionRouter = router;
export default router;

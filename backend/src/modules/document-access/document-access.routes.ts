import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate } from "../../middleware/validate.middleware.js";
import { documentAccessController } from "./document-access.controller.js";
import { setDocumentAccessSchema } from "./document-access.validator.js";

const router = Router();

// All document-access endpoints strictly require an authenticated user
router.use(authenticate);

// 1. GET /api/workspaces/:workspaceId/documents/:documentId/access — List member access for a document
router.get("/:workspaceId/documents/:documentId/access",documentAccessController.getAccess);

// 1b. GET /api/workspaces/:workspaceId/documents/:documentId/access/me — The caller's own access and capabilities
router.get("/:workspaceId/documents/:documentId/access/me",documentAccessController.getMyAccess);

// 2. PATCH /api/workspaces/:workspaceId/documents/:documentId/access/:userId — Set or update document access override
router.patch("/:workspaceId/documents/:documentId/access/:userId",validate(setDocumentAccessSchema),documentAccessController.setAccess);

// 3. DELETE /api/workspaces/:workspaceId/documents/:documentId/access/:userId — Remove document access override
router.delete("/:workspaceId/documents/:documentId/access/:userId",documentAccessController.removeAccess);

export const documentAccessRouter = router;
export default router;

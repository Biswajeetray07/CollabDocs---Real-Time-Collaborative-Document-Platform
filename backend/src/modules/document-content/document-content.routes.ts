import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate } from "../../middleware/validate.middleware.js";
import { documentContentController } from "./document-content.controller.js";
import { updateDocumentContentSchema } from "./document-content.validator.js";

const router = Router();

// All document-content endpoints strictly require an authenticated user
router.use(authenticate);

// 1. GET /api/documents/:documentId/content — Retrieve document content
router.get("/:documentId/content", documentContentController.getContent);

// 2. PUT /api/documents/:documentId/content — Update document content with OCC revision check
router.put("/:documentId/content", validate(updateDocumentContentSchema), documentContentController.updateContent);

export const documentContentRouter = router;
export default router;

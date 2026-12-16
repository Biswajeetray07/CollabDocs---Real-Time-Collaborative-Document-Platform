import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validateQuery } from "../../middleware/validate.middleware.js";
import { recentDocumentController } from "./recent-document.controller.js";
import { listRecentDocumentsQuerySchema } from "./recent-document.validator.js";

const router = Router();

// GET /api/documents/recent — the current user's recently opened documents
router.get(
  "/recent",
  authenticate,
  validateQuery(listRecentDocumentsQuerySchema),
  recentDocumentController.list,
);

export const recentDocumentRouter = router;
export default router;

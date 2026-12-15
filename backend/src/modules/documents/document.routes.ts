import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate, validateQuery } from "../../middleware/validate.middleware.js";
import { documentController } from "./document.controller.js";
import {
  createDocumentSchema,
  updateDocumentSchema,
  moveDocumentSchema,
  listSharedWithMeQuerySchema,
  listDocumentsQuerySchema,
} from "./document.validator.js";

// ============================================================================
// 1. Shared With Me Router (mounted at /api/documents)
// ============================================================================
const sharedRouter = Router();

// GET /api/documents/shared-with-me — List documents directly shared with authenticated user
sharedRouter.get(
  "/shared-with-me",
  authenticate,
  validateQuery(listSharedWithMeQuerySchema),
  documentController.getSharedWithMe,
);

export const sharedWithMeRouter = sharedRouter;

// ============================================================================
// 2. Workspace Document Router (mounted at /api/workspaces)
// ============================================================================
const workspaceRouter = Router();

// All document endpoints strictly require an authenticated user
workspaceRouter.use(authenticate);

// 1. POST /api/workspaces/:workspaceId/documents — Create a new document
workspaceRouter.post(
  "/:workspaceId/documents",
  validate(createDocumentSchema),
  documentController.create,
);

// 2. GET /api/workspaces/:workspaceId/documents — List documents in workspace
workspaceRouter.get(
  "/:workspaceId/documents",
  validateQuery(listDocumentsQuerySchema),
  documentController.list,
);

// 3. GET /api/workspaces/:workspaceId/documents/:documentId — Get document details
workspaceRouter.get("/:workspaceId/documents/:documentId", documentController.getById);

// 4. PATCH /api/workspaces/:workspaceId/documents/:documentId — Rename a document
workspaceRouter.patch(
  "/:workspaceId/documents/:documentId",
  validate(updateDocumentSchema),
  documentController.rename,
);

// 5. PATCH /api/workspaces/:workspaceId/documents/:documentId/move — Move a document
workspaceRouter.patch(
  "/:workspaceId/documents/:documentId/move",
  validate(moveDocumentSchema),
  documentController.move,
);

// 6. DELETE /api/workspaces/:workspaceId/documents/:documentId — Delete a document
workspaceRouter.delete(
  "/:workspaceId/documents/:documentId",
  documentController.delete,
);

export const documentRouter = workspaceRouter;
export default workspaceRouter;

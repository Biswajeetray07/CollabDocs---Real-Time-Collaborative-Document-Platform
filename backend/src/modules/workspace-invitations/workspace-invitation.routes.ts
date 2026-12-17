import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import {
  validate,
  validateParams,
  validateQuery,
} from "../../middleware/validate.middleware.js";
import { workspaceInvitationController } from "./workspace-invitation.controller.js";
import { createInvitationUserLimit } from "./workspace-invitation.rate-limits.js";
import {
  workspaceIdParamSchema,
  createWorkspaceInvitationBodySchema,
  listWorkspaceInvitationsQuerySchema,
  listReceivedInvitationsQuerySchema,
  invitationIdParamSchema,
  respondToInvitationSchema,
} from "./workspace-invitation.validator.js";

const router = Router();

// All workspace invitation endpoints strictly require an authenticated user.
// PERF-01: `authenticate` is applied per route, not with router.use. This router is mounted at
// the broad "/api" prefix, so router-level auth ran for every unmatched /api/* request (an
// extra auth pass, and a 401 instead of 404 for unknown paths without a token).
// Every route below MUST list `authenticate` first.

// 1. GET /invitations/received — List received invitations for authenticated recipient
// Registered before /invitations/:invitationId/* to avoid any route parameter conflict
router.get(
  "/invitations/received",
  authenticate,
  validateQuery(listReceivedInvitationsQuerySchema),
  workspaceInvitationController.listReceivedInvitations,
);

// 2. PATCH /invitations/:invitationId/respond — Accept or decline an invitation
router.patch(
  "/invitations/:invitationId/respond",
  authenticate,
  validateParams(invitationIdParamSchema),
  validate(respondToInvitationSchema),
  workspaceInvitationController.respondToInvitation,
);

// 3. PATCH /invitations/:invitationId/cancel — Cancel a pending invitation (OWNER/ADMIN)
router.patch(
  "/invitations/:invitationId/cancel",
  authenticate,
  validateParams(invitationIdParamSchema),
  workspaceInvitationController.cancelInvitation,
);

// 4. POST /workspaces/:workspaceId/invitations — Create a new invitation (OWNER/ADMIN).
//    Sends an email, so it is rate limited per user (see workspace-invitation.rate-limits.ts).
router.post(
  "/workspaces/:workspaceId/invitations",
  authenticate,
  createInvitationUserLimit,
  validateParams(workspaceIdParamSchema),
  validate(createWorkspaceInvitationBodySchema),
  workspaceInvitationController.createInvitation,
);

// 5. GET /workspaces/:workspaceId/invitations — List invitations for a workspace (OWNER/ADMIN)
router.get(
  "/workspaces/:workspaceId/invitations",
  authenticate,
  validateParams(workspaceIdParamSchema),
  validateQuery(listWorkspaceInvitationsQuerySchema),
  workspaceInvitationController.listWorkspaceInvitations,
);

export const workspaceInvitationRouter = router;
export default router;

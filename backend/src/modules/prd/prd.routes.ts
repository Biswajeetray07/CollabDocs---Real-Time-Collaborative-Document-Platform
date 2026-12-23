import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { validate, validateParams } from "../../middleware/validate.middleware.js";
import { prdController } from "./prd.controller.js";
import { prdParamsSchema, updatePrdSchema } from "./prd.validator.js";

/**
 * Changes one user may make per minute, all together: a review request notifies every admin and
 * an approval stores a copy of the text, so this stops scripts, not people.
 */
const changePrdUserLimit = rateLimit({
  name: "change-prd:user",
  windowMs: 60 * 1000,
  max: 30,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

const PATH = "/:workspaceId/documents/:documentId/prd";
const params = validateParams(prdParamsSchema);

const router = Router();

router.use(authenticate);

// GET /api/workspaces/:workspaceId/documents/:documentId/prd: owner, target date, approval
router.get(PATH, params, prdController.getDetails);

// PATCH .../prd: change the owner or target date (editors)
router.patch(
  PATH,
  changePrdUserLimit,
  params,
  validate(updatePrdSchema),
  prdController.updateDetails,
);

// POST / DELETE .../prd/review-request: ask for an approval, or take that back (editors)
router.post(`${PATH}/review-request`, changePrdUserLimit, params, prdController.requestReview);
router.delete(`${PATH}/review-request`, changePrdUserLimit, params, prdController.withdrawReview);

// POST / DELETE .../prd/approval: approve, or remove the approval (workspace owners and admins)
router.post(`${PATH}/approval`, changePrdUserLimit, params, prdController.approve);
router.delete(`${PATH}/approval`, changePrdUserLimit, params, prdController.removeApproval);

export const prdRouter = router;

import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { validate, validateParams } from "../../middleware/validate.middleware.js";
import { resumeController } from "./resume.controller.js";
import { resumeParamsSchema, updateResumeSchema } from "./resume.validator.js";

/** Changes one user may make per minute: stops scripts, not people. */
const changeResumeUserLimit = rateLimit({
  name: "change-resume:user",
  windowMs: 60 * 1000,
  max: 60,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

const PATH = "/:workspaceId/documents/:documentId/resume";
const params = validateParams(resumeParamsSchema);

const router = Router();

router.use(authenticate);

// GET /api/workspaces/:workspaceId/documents/:documentId/resume: name, contact details, design
router.get(PATH, params, resumeController.getDetails);

// PATCH .../resume: change them (editors)
router.patch(
  PATH,
  changeResumeUserLimit,
  params,
  validate(updateResumeSchema),
  resumeController.updateDetails,
);

export const resumeRouter = router;

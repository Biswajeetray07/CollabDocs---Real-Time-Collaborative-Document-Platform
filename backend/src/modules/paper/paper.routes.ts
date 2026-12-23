import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { rateLimit } from "../../middleware/rate-limit.middleware.js";
import { validate, validateParams } from "../../middleware/validate.middleware.js";
import { paperController } from "./paper.controller.js";
import {
  addSourcesSchema,
  findSourceSchema,
  lookUpDoiSchema,
  paperParamsSchema,
  searchSourcesSchema,
  sourceParamsSchema,
  sourceSchema,
  updatePaperSchema,
} from "./paper.validator.js";

/** Changes one user may make per minute: stops scripts, not people. */
const changePaperUserLimit = rateLimit({
  name: "change-paper:user",
  windowMs: 60 * 1000,
  max: 60,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

/** Fewer: each one is a request to Crossref, and to DataCite when Crossref has no answer. */
const lookUpDoiUserLimit = rateLimit({
  name: "look-up-doi:user",
  windowMs: 60 * 1000,
  max: 20,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

/**
 * For searches at Crossref. A whole list is looked up one by one, a little slower than one a
 * second (Crossref's limit).
 */
const findSourceUserLimit = rateLimit({
  name: "find-source:user",
  windowMs: 60 * 1000,
  max: 70,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

const PATH = "/:workspaceId/documents/:documentId/paper";
const params = validateParams(paperParamsSchema);

const router = Router();

router.use(authenticate);

// GET /api/workspaces/:workspaceId/documents/:documentId/paper: format, authors, keywords
router.get(PATH, params, paperController.getDetails);

// PATCH .../paper: change them (editors)
router.patch(
  PATH,
  changePaperUserLimit,
  params,
  validate(updatePaperSchema),
  paperController.updateDetails,
);

// POST .../paper/doi: what Crossref or DataCite knows about a DOI (editors); saves nothing
router.post(
  `${PATH}/doi`,
  lookUpDoiUserLimit,
  params,
  validate(lookUpDoiSchema),
  paperController.lookUpDoi,
);

// POST .../paper/sources: add a source (editors)
router.post(
  `${PATH}/sources`,
  changePaperUserLimit,
  params,
  validate(sourceSchema),
  paperController.addSource,
);

// POST .../paper/sources/import: add those of a typed list; ones the paper has are kept (editors)
router.post(
  `${PATH}/sources/import`,
  changePaperUserLimit,
  params,
  validate(addSourcesSchema),
  paperController.addSources,
);

// POST .../paper/find-source: Crossref's record of a typed reference (editors); saves nothing
router.post(
  `${PATH}/find-source`,
  findSourceUserLimit,
  params,
  validate(findSourceSchema),
  paperController.findSource,
);

// POST .../paper/search-sources: works at Crossref about some words (editors); saves nothing
router.post(
  `${PATH}/search-sources`,
  findSourceUserLimit,
  params,
  validate(searchSourcesSchema),
  paperController.searchSources,
);

// PUT .../paper/sources/:sourceId: change it (editors)
router.put(
  `${PATH}/sources/:sourceId`,
  changePaperUserLimit,
  validateParams(sourceParamsSchema),
  validate(sourceSchema),
  paperController.updateSource,
);

// DELETE .../paper/sources/:sourceId: remove it (editors)
router.delete(
  `${PATH}/sources/:sourceId`,
  changePaperUserLimit,
  validateParams(sourceParamsSchema),
  paperController.deleteSource,
);

export const paperRouter = router;

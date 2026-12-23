import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { clientIp, rateLimit } from "../../middleware/rate-limit.middleware.js";
import { validate, validateParams } from "../../middleware/validate.middleware.js";
import { blogController } from "./blog.controller.js";
import { blogParamsSchema, publicPostParamsSchema, updateBlogSchema } from "./blog.validator.js";

/** Changes one user may make per minute, all together: stops scripts, not people. */
const changeBlogUserLimit = rateLimit({
  name: "change-blog:user",
  windowMs: 60 * 1000,
  max: 60,
  key: (req) => (req.user ? `user|${req.user.id}` : null),
});

/** Public posts one address may open per minute: many readers can share one (an office). */
const readPostIpLimit = rateLimit({
  name: "read-post:ip",
  windowMs: 60 * 1000,
  max: 120,
  key: (req) => `ip|${clientIp(req)}`,
});

const PATH = "/:workspaceId/documents/:documentId/blog";
const params = validateParams(blogParamsSchema);

const router = Router();

router.use(authenticate);

// GET /api/workspaces/:workspaceId/documents/:documentId/blog: summary, tags, author, status
router.get(PATH, params, blogController.getDetails);

// PATCH .../blog: change the summary or tags (editors)
router.patch(
  PATH,
  changeBlogUserLimit,
  params,
  validate(updateBlogSchema),
  blogController.updateDetails,
);

// POST / DELETE .../blog/publish-request: ask for publishing, or take that back (editors)
router.post(`${PATH}/publish-request`, changeBlogUserLimit, params, blogController.requestPublish);
router.delete(
  `${PATH}/publish-request`,
  changeBlogUserLimit,
  params,
  blogController.withdrawRequest,
);

// POST / DELETE .../blog/publication: publish or update, or unpublish (owners and admins)
router.post(`${PATH}/publication`, changeBlogUserLimit, params, blogController.publish);
router.delete(`${PATH}/publication`, changeBlogUserLimit, params, blogController.unpublish);

export const blogRouter = router;

// GET /api/blog/:slug: a published post, for anyone. No authentication, on purpose.
export const publicBlogRouter = Router();
publicBlogRouter.get(
  "/:slug",
  readPostIpLimit,
  validateParams(publicPostParamsSchema),
  blogController.getPublicPost,
);

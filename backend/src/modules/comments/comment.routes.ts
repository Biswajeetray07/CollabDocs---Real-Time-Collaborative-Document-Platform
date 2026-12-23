import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate, validateParams, validateQuery } from "../../middleware/validate.middleware.js";
import { commentController } from "./comment.controller.js";
import {
  createCommentSchema,
  getCommentsQuerySchema,
  getOpenThreadsQuerySchema,
  getResolvedThreadsQuerySchema,
  commentIdParamSchema,
  resolveCommentSchema,
  updateCommentSchema,
} from "./comment.validator.js";

const router = Router();

router.use(authenticate);

// 1. POST / — Create a comment: general, on a line or selection (anchor + quote), or a reply (parentId)
router.post("/", validate(createCommentSchema), commentController.create);

// 2. GET / — Every comment of a target, flat, newest first (paged)
router.get("/", validateQuery(getCommentsQuerySchema), commentController.list);

// 3. GET /threads — Every open conversation of a target with its replies (capped)
router.get("/threads", validateQuery(getOpenThreadsQuerySchema), commentController.listOpenThreads);

// 4. GET /threads/resolved — Resolved conversations with their replies, newest first (paged)
router.get(
  "/threads/resolved",
  validateQuery(getResolvedThreadsQuerySchema),
  commentController.listResolvedThreads,
);

// 5. PATCH /:id/resolve — Resolve or reopen a conversation
router.patch(
  "/:id/resolve",
  validateParams(commentIdParamSchema),
  validate(resolveCommentSchema),
  commentController.resolve,
);

// 6. PATCH /:id — Update own comment
router.patch("/:id", validateParams(commentIdParamSchema), validate(updateCommentSchema), commentController.update);

// 7. DELETE /:id — Delete own comment (a conversation's replies go with it)
router.delete("/:id", validateParams(commentIdParamSchema), commentController.delete);

export const commentRouter = router;
export default router;

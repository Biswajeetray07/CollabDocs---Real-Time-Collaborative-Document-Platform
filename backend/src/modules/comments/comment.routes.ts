import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate, validateParams, validateQuery } from "../../middleware/validate.middleware.js";
import { commentController } from "./comment.controller.js";
import { createCommentSchema, getCommentsQuerySchema, commentIdParamSchema, updateCommentSchema } from "./comment.validator.js";

const router = Router();

router.use(authenticate);

// 1. POST / — Create a new comment
router.post("/", validate(createCommentSchema), commentController.create);

// 2. GET / — Get comments for a target
router.get("/", validateQuery(getCommentsQuerySchema), commentController.list);

// 3. PATCH /:id — Update own comment
router.patch("/:id", validateParams(commentIdParamSchema), validate(updateCommentSchema), commentController.update);

// 4. DELETE /:id — Delete own comment
router.delete("/:id", validateParams(commentIdParamSchema), commentController.delete);

export const commentRouter = router;
export default router;

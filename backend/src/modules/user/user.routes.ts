import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate } from "../../middleware/validate.middleware.js";
import { userController } from "./user.controller.js";
import { updateProfileSchema } from "./user.validator.js";

const router = Router();

// GET /api/users/me (requires valid Bearer access token)
router.get("/me", authenticate, userController.me);

// PATCH /api/users/me — update the current user's name
router.patch("/me", authenticate, validate(updateProfileSchema), userController.updateMe);

export const userRouter = router;
export default router;

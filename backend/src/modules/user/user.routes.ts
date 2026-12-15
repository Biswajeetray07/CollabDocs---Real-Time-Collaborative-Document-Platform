import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { userController } from "./user.controller.js";

const router = Router();

// GET /api/users/me (requires valid Bearer access token)
router.get("/me", authenticate, userController.me);

export const userRouter = router;
export default router;
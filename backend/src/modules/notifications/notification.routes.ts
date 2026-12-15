import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validateParams, validateQuery } from "../../middleware/validate.middleware.js";
import { notificationController } from "./notification.controller.js";
import { listNotificationsQuerySchema, notificationIdParamSchema} from "./notification.validator.js";

const router = Router();

// All notification endpoints strictly require an authenticated user
router.use(authenticate);

// 1. GET / — Retrieves paginated notifications with optional unread-only filter
router.get("/", validateQuery(listNotificationsQuerySchema),notificationController.list);

// 2. GET /unread-count — Retrieves total count of unread notifications
router.get("/unread-count", notificationController.getUnreadCount);

// 3. PATCH /read-all — Marks all unread notifications as read
router.patch("/read-all", notificationController.markAllAsRead);

// 4. PATCH /:id/read — Marks a single notification as read
router.patch("/:id/read", validateParams(notificationIdParamSchema), notificationController.markAsRead);

export const notificationRouter = router;
export default router;
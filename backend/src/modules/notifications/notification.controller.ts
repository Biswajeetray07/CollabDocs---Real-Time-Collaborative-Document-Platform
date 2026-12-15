import type { Request, Response, NextFunction } from "express";
import { notificationService, NotificationService } from "./notification.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type {
  ListNotificationsQueryInput,
  NotificationIdParamInput,
} from "./notification.validator.js";

export class NotificationController {
  constructor(
    private readonly service: NotificationService = notificationService,
  ) {}

  /**
   * GET /api/notifications
   * Retrieves a paginated list of notifications for the authenticated recipient.
   */
  list = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const query = res.locals.query as ListNotificationsQueryInput | undefined;
      const result = await this.service.listNotifications(req.user.id, query);

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/notifications/unread-count
   * Retrieves the count of unread notifications for the authenticated recipient.
   */
  getUnreadCount = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const result = await this.service.getUnreadCount(req.user.id);

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/notifications/:id/read
   * Marks a single notification as read for the authenticated recipient.
   */
  markAsRead = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { id } = res.locals.params as NotificationIdParamInput;
      const result = await this.service.markAsRead(req.user.id, id);

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PATCH /api/notifications/read-all
   * Marks all unread notifications as read for the authenticated recipient.
   */
  markAllAsRead = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const result = await this.service.markAllAsRead(req.user.id);

      sendSuccess(res, result, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const notificationController = new NotificationController();

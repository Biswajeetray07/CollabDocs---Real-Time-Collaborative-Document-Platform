import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Request, Response, NextFunction } from "express";
import { NotificationController } from "./notification.controller.js";
import type { NotificationService } from "./notification.service.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type {
  ListNotificationsQueryInput,
  NotificationIdParamInput,
} from "./notification.validator.js";

// Deterministic test fixtures
const USER_ID = "00000000-0000-4000-8000-000000000001";
const NOTIFICATION_ID = "00000000-0000-4000-8000-000000000010";

type MockNotificationService = {
  listNotifications: ReturnType<typeof vi.fn>;
  getUnreadCount: ReturnType<typeof vi.fn>;
  markAsRead: ReturnType<typeof vi.fn>;
  markAllAsRead: ReturnType<typeof vi.fn>;
};

function createMockRequest(overrides: Partial<Request> = {}): Request {
  return {
    user: {
      id: USER_ID,
      email: "test@example.com",
      name: "Test User",
      isEmailVerified: true,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
    },
    params: {},
    query: {},
    body: {},
    ...overrides,
  } as unknown as Request;
}

function createMockResponse(): Response {
  const res = {
    status: vi.fn(),
    json: vi.fn(),
    locals: {},
  } as unknown as Response;
  (res.status as ReturnType<typeof vi.fn>).mockReturnValue(res);
  (res.json as ReturnType<typeof vi.fn>).mockReturnValue(res);
  return res;
}

function createMockNext(): NextFunction {
  return vi.fn() as unknown as NextFunction;
}

describe("NotificationController", () => {
  let mockService: MockNotificationService;
  let controller: NotificationController;
  let req: Request;
  let res: Response;
  let next: NextFunction;

  beforeEach(() => {
    mockService = {
      listNotifications: vi.fn(),
      getUnreadCount: vi.fn(),
      markAsRead: vi.fn(),
      markAllAsRead: vi.fn(),
    };

    controller = new NotificationController(
      mockService as unknown as NotificationService,
    );

    req = createMockRequest();
    res = createMockResponse();
    next = createMockNext();
  });

  describe("constructor", () => {
    it("instantiates with default notificationService singleton when no service is provided", () => {
      const defaultController = new NotificationController();
      expect(defaultController).toBeInstanceOf(NotificationController);
    });
  });

  describe("list", () => {
    it("calls service with authenticated user ID and validated query, returning HTTP 200", async () => {
      const validatedQuery: ListNotificationsQueryInput = {
        limit: 10,
        cursor: undefined,
        unreadOnly: true,
      };
      res.locals.query = validatedQuery;

      const mockResult = {
        items: [],
        nextCursor: null,
      };
      mockService.listNotifications.mockResolvedValue(mockResult);

      await controller.list(req, res, next);

      expect(mockService.listNotifications).toHaveBeenCalledTimes(1);
      expect(mockService.listNotifications).toHaveBeenCalledWith(
        USER_ID,
        validatedQuery,
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockResult,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("handles undefined res.locals.query and passes undefined options to service", async () => {
      res.locals.query = undefined;

      const mockResult = { items: [], nextCursor: null };
      mockService.listNotifications.mockResolvedValue(mockResult);

      await controller.list(req, res, next);

      expect(mockService.listNotifications).toHaveBeenCalledWith(
        USER_ID,
        undefined,
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockResult,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("forwards UnauthorizedError to next and does not call service when req.user is missing", async () => {
      req = createMockRequest({ user: undefined });

      await controller.list(req, res, next);

      expect(mockService.listNotifications).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error.message).toBe("User is not authenticated");
      expect(error.statusCode).toBe(401);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("forwards service errors to next", async () => {
      const serviceError = new Error("Database query failure");
      mockService.listNotifications.mockRejectedValue(serviceError);

      await controller.list(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe("getUnreadCount", () => {
    it("calls service with authenticated user ID and returns HTTP 200 with unread count", async () => {
      const mockResult = { unreadCount: 7 };
      mockService.getUnreadCount.mockResolvedValue(mockResult);

      await controller.getUnreadCount(req, res, next);

      expect(mockService.getUnreadCount).toHaveBeenCalledTimes(1);
      expect(mockService.getUnreadCount).toHaveBeenCalledWith(USER_ID);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockResult,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("forwards UnauthorizedError to next and does not call service when req.user is missing", async () => {
      req = createMockRequest({ user: undefined });

      await controller.getUnreadCount(req, res, next);

      expect(mockService.getUnreadCount).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error.message).toBe("User is not authenticated");
      expect(error.statusCode).toBe(401);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("forwards service errors to next", async () => {
      const serviceError = new Error("Database count failure");
      mockService.getUnreadCount.mockRejectedValue(serviceError);

      await controller.getUnreadCount(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe("markAsRead", () => {
    it("extracts notification ID from res.locals.params, calls service, and returns HTTP 200", async () => {
      const validatedParams: NotificationIdParamInput = { id: NOTIFICATION_ID };
      res.locals.params = validatedParams;

      const mockResult = {
        id: NOTIFICATION_ID,
        eventType: "WORKSPACE_INVITATION_RECEIVED",
        readAt: "2026-10-26T20:00:00.000Z",
      };
      mockService.markAsRead.mockResolvedValue(mockResult);

      await controller.markAsRead(req, res, next);

      expect(mockService.markAsRead).toHaveBeenCalledTimes(1);
      expect(mockService.markAsRead).toHaveBeenCalledWith(
        USER_ID,
        NOTIFICATION_ID,
      );
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockResult,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("forwards UnauthorizedError to next and does not call service when req.user is missing", async () => {
      req = createMockRequest({ user: undefined });
      res.locals.params = { id: NOTIFICATION_ID };

      await controller.markAsRead(req, res, next);

      expect(mockService.markAsRead).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error.message).toBe("User is not authenticated");
      expect(error.statusCode).toBe(401);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("forwards service errors to next", async () => {
      res.locals.params = { id: NOTIFICATION_ID };
      const serviceError = new Error("Notification not found");
      mockService.markAsRead.mockRejectedValue(serviceError);

      await controller.markAsRead(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
    });
  });

  describe("markAllAsRead", () => {
    it("calls service with authenticated user ID and returns HTTP 200 with updated count", async () => {
      const mockResult = { updatedCount: 4 };
      mockService.markAllAsRead.mockResolvedValue(mockResult);

      await controller.markAllAsRead(req, res, next);

      expect(mockService.markAllAsRead).toHaveBeenCalledTimes(1);
      expect(mockService.markAllAsRead).toHaveBeenCalledWith(USER_ID);
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        data: mockResult,
      });
      expect(next).not.toHaveBeenCalled();
    });

    it("forwards UnauthorizedError to next and does not call service when req.user is missing", async () => {
      req = createMockRequest({ user: undefined });

      await controller.markAllAsRead(req, res, next);

      expect(mockService.markAllAsRead).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(1);
      const error = (next as ReturnType<typeof vi.fn>).mock.calls[0][0];
      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error.message).toBe("User is not authenticated");
      expect(error.statusCode).toBe(401);
      expect(res.status).not.toHaveBeenCalled();
    });

    it("forwards service errors to next", async () => {
      const serviceError = new Error("Bulk update failure");
      mockService.markAllAsRead.mockRejectedValue(serviceError);

      await controller.markAllAsRead(req, res, next);

      expect(next).toHaveBeenCalledTimes(1);
      expect(next).toHaveBeenCalledWith(serviceError);
      expect(res.status).not.toHaveBeenCalled();
    });
  });
});

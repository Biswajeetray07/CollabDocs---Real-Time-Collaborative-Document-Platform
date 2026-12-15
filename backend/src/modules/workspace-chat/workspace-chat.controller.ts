import type { Request, Response, NextFunction } from "express";
import {
  workspaceChatService,
  WorkspaceChatService,
} from "./workspace-chat.service.js";
import { sendSuccess } from "../../lib/response.js";
import { UnauthorizedError } from "../../errors/app.error.js";
import type {
  SendMessageInput,
  GetMessagesQueryInput,
  AdvanceReadCursorInput,
} from "./workspace-chat.validator.js";

export class WorkspaceChatController {
  constructor(
    private readonly service: WorkspaceChatService = workspaceChatService,
  ) {}

  /**
   * GET /api/workspaces/:workspaceId/chat
   * Retrieves or lazily creates the workspace chat room.
   */
  getChat = async (
    req: Request<{ workspaceId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      const chat = await this.service.getChat(workspaceId, req.user.id);

      sendSuccess(res, chat, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces/:workspaceId/chat/messages
   * Retrieves paginated messages in ascending chronological order with next cursor.
   */
  getMessages = async (
    req: Request<{ workspaceId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      const query = (res.locals.query ?? req.query) as GetMessagesQueryInput;
      const messages = await this.service.getMessages(
        workspaceId,
        req.user.id,
        query,
      );

      sendSuccess(res, messages, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * POST /api/workspaces/:workspaceId/chat/messages
   * Posts a new message in the workspace chat room.
   */
  sendMessage = async (
    req: Request<{ workspaceId: string }, unknown, SendMessageInput>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      const body = (res.locals.body ?? req.body) as SendMessageInput;
      const message = await this.service.sendMessage(
        workspaceId,
        req.user.id,
        body,
      );

      sendSuccess(res, message, 201);
    } catch (error) {
      next(error);
    }
  };

  /**
   * DELETE /api/workspaces/:workspaceId/chat/messages/:messageId
   * Soft-deletes a message with role-based checks and idempotent response.
   */
  deleteMessage = async (
    req: Request<{ workspaceId: string; messageId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId, messageId } = req.params;
      const deletedMessage = await this.service.deleteMessage(
        workspaceId,
        messageId,
        req.user.id,
      );

      sendSuccess(res, deletedMessage, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * PUT /api/workspaces/:workspaceId/chat/read
   * Monotonically advances the user's read cursor to messageId.
   */
  advanceReadCursor = async (
    req: Request<{ workspaceId: string }, unknown, AdvanceReadCursorInput>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      const body = (res.locals.body ?? req.body) as AdvanceReadCursorInput;
      const readState = await this.service.advanceReadCursor(
        workspaceId,
        req.user.id,
        body.messageId,
      );

      sendSuccess(res, readState, 200);
    } catch (error) {
      next(error);
    }
  };

  /**
   * GET /api/workspaces/:workspaceId/chat/unread
   * Retrieves unread message count and hasUnread status.
   */
  getUnreadCount = async (
    req: Request<{ workspaceId: string }>,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      if (!req.user) {
        throw new UnauthorizedError("User is not authenticated");
      }

      const { workspaceId } = req.params;
      const unread = await this.service.getUnreadCount(
        workspaceId,
        req.user.id,
      );

      sendSuccess(res, unread, 200);
    } catch (error) {
      next(error);
    }
  };
}

export const workspaceChatController = new WorkspaceChatController();

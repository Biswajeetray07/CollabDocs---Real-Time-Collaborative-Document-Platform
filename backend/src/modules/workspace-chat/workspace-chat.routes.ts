import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import {
  validate,
  validateParams,
  validateQuery,
} from "../../middleware/validate.middleware.js";
import { workspaceChatController } from "./workspace-chat.controller.js";
import { sendMessageUserLimit } from "./workspace-chat.rate-limits.js";
import {
  workspaceIdParamSchema,
  chatMessageParamsSchema,
  sendMessageSchema,
  getMessagesQuerySchema,
  advanceReadCursorSchema,
} from "./workspace-chat.validator.js";

const router = Router();

// All workspace chat endpoints strictly require an authenticated user
router.use(authenticate);

// 1. GET /api/workspaces/:workspaceId/chat — Get or lazily create workspace chat room
router.get(
  "/:workspaceId/chat",
  validateParams(workspaceIdParamSchema),
  workspaceChatController.getChat,
);

// 2. GET /api/workspaces/:workspaceId/chat/messages — Keyset paginated chat messages
router.get(
  "/:workspaceId/chat/messages",
  validateParams(workspaceIdParamSchema),
  validateQuery(getMessagesQuerySchema),
  workspaceChatController.getMessages,
);

// 3. POST /api/workspaces/:workspaceId/chat/messages — Send a new chat message
//    (per-user limit first: a flood is refused before any validation or database work)
router.post(
  "/:workspaceId/chat/messages",
  sendMessageUserLimit,
  validateParams(workspaceIdParamSchema),
  validate(sendMessageSchema),
  workspaceChatController.sendMessage,
);

// 4. DELETE /api/workspaces/:workspaceId/chat/messages/:messageId — Soft-delete a chat message
router.delete(
  "/:workspaceId/chat/messages/:messageId",
  validateParams(chatMessageParamsSchema),
  workspaceChatController.deleteMessage,
);

// 5. PUT /api/workspaces/:workspaceId/chat/read — Monotonically advance read cursor
router.put(
  "/:workspaceId/chat/read",
  validateParams(workspaceIdParamSchema),
  validate(advanceReadCursorSchema),
  workspaceChatController.advanceReadCursor,
);

// 6. GET /api/workspaces/:workspaceId/chat/unread — Get unread messages count
router.get(
  "/:workspaceId/chat/unread",
  validateParams(workspaceIdParamSchema),
  workspaceChatController.getUnreadCount,
);

export const workspaceChatRouter = router;
export default router;


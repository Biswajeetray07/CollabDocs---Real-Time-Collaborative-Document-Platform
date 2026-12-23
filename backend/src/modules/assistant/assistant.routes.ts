import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate, validateParams } from "../../middleware/validate.middleware.js";
import { chat, feedback } from "./assistant.controller.js";
import {
  assistantDayLimit,
  assistantFeedbackLimit,
  assistantMinuteLimit,
} from "./assistant.rate-limits.js";
import { deleteChat, getChat, listChats, saveChat } from "./assistant-chats.controller.js";
import {
  assistantChatParamsSchema,
  assistantChatSchema,
  assistantFeedbackSchema,
  assistantParamsSchema,
  saveAssistantChatSchema,
} from "./assistant.validator.js";

const router = Router();

router.use(authenticate);

// POST /api/workspaces/:workspaceId/assistant/chat — streams the assistant's answer (SSE).
// Per-user limits first, so a flood is refused before any validation or model call.
router.post(
  "/:workspaceId/assistant/chat",
  assistantMinuteLimit,
  assistantDayLimit,
  validateParams(assistantParamsSchema),
  validate(assistantChatSchema),
  chat,
);

// POST /api/workspaces/:workspaceId/assistant/feedback — 👍/👎 on an answer (logged).
router.post(
  "/:workspaceId/assistant/feedback",
  assistantFeedbackLimit,
  validateParams(assistantParamsSchema),
  validate(assistantFeedbackSchema),
  feedback,
);

// /api/workspaces/:workspaceId/assistant/chats — the caller's own saved chats.
router.get("/:workspaceId/assistant/chats", validateParams(assistantParamsSchema), listChats);
router
  .route("/:workspaceId/assistant/chats/:chatId")
  .all(validateParams(assistantChatParamsSchema))
  .get(getChat)
  .put(validate(saveAssistantChatSchema), saveChat)
  .delete(deleteChat);

export const assistantRouter = router;

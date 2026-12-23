import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { validate, validateParams } from "../../middleware/validate.middleware.js";
import { chat, feedback } from "./assistant.controller.js";
import {
  assistantDayLimit,
  assistantFeedbackLimit,
  assistantMinuteLimit,
} from "./assistant.rate-limits.js";
import {
  assistantChatSchema,
  assistantFeedbackSchema,
  assistantParamsSchema,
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

export const assistantRouter = router;

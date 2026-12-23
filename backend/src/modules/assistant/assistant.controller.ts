import type { Request, Response } from "express";
import { env } from "../../config/env.js";
import {
  BadRequestError,
  ServiceUnavailableError,
  UnauthorizedError,
} from "../../errors/app.error.js";
import { logger } from "../../lib/logger.js";
import { getMembershipOrThrow } from "../memberships/membership.guard.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import type { AssistantChatInput, AssistantFeedbackInput } from "./assistant.validator.js";

const NOT_SET_UP = "The assistant is not set up on this server.";
const UNAVAILABLE = "The assistant is unavailable right now. Please try again.";

function sseError(message: string): string {
  return `event: error\ndata: ${JSON.stringify({ message })}\n\n`;
}

/**
 * POST /api/workspaces/:workspaceId/assistant/chat
 *
 * Checks the caller is a member of the workspace, then forwards the request to the AI service
 * and passes its server-sent events straight through. If the browser goes away, the request to
 * the AI service is cancelled too, so the model stops generating.
 */
export async function chat(req: Request, res: Response): Promise<void> {
  if (!req.user) {
    throw new UnauthorizedError("User is not authenticated");
  }
  const { workspaceId } = res.locals.params as { workspaceId: string };
  const body = res.locals.body as AssistantChatInput;

  await getMembershipOrThrow(membershipRepository, workspaceId, req.user.id);

  if (!env.AI_SERVICE_URL || !env.AI_SERVICE_TOKEN) {
    throw new ServiceUnavailableError(NOT_SET_UP);
  }

  // The agent's tools call this API back as the user (read-only), so it sees only what they
  // can see. authenticate() has already checked the header is "Bearer <token>".
  const userToken = req.headers.authorization?.slice("Bearer ".length) ?? "";

  const abort = new AbortController();
  res.on("close", () => abort.abort());

  let upstream: globalThis.Response;
  try {
    upstream = await fetch(`${env.AI_SERVICE_URL}/chat`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Internal-Token": env.AI_SERVICE_TOKEN,
        "X-User-Token": userToken,
      },
      body: JSON.stringify({ workspaceId, ...body }),
      signal: abort.signal,
    });
  } catch (error) {
    if (abort.signal.aborted) return;
    logger.error({ err: error }, "AI service unreachable");
    throw new ServiceUnavailableError(UNAVAILABLE);
  }

  if (!upstream.ok || !upstream.body) {
    // 422: the AI service rejected the request (e.g. a card without the text it needs).
    if (upstream.status === 422) {
      throw new BadRequestError("The assistant cannot do that with the current document or selection.");
    }
    logger.error({ status: upstream.status }, "AI service refused the request");
    throw new ServiceUnavailableError(UNAVAILABLE);
  }

  res.status(200).set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();

  const reader = upstream.body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      res.write(value);
    }
  } catch (error) {
    if (!abort.signal.aborted) {
      logger.error({ err: error }, "AI service stream broke");
      res.write(sseError(UNAVAILABLE));
    }
  } finally {
    res.end();
  }
}

/**
 * POST /api/workspaces/:workspaceId/assistant/feedback
 *
 * Records a 👍/👎 on an answer in the logs, next to its run id, so ratings can be matched with
 * the AI service's run log (model, prompt version, timings). No database: the logs are enough
 * to spot a prompt or model change that made answers worse.
 */
export async function feedback(req: Request, res: Response): Promise<void> {
  if (!req.user) {
    throw new UnauthorizedError("User is not authenticated");
  }
  const { workspaceId } = res.locals.params as { workspaceId: string };
  const { runId, rating } = res.locals.body as AssistantFeedbackInput;

  await getMembershipOrThrow(membershipRepository, workspaceId, req.user.id);

  logger.info({ workspaceId, userId: req.user.id, runId, rating }, "Assistant feedback");
  res.status(204).end();
}

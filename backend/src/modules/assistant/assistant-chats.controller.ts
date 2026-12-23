import type { Request, Response } from "express";
import { ConflictError, NotFoundError, UnauthorizedError } from "../../errors/app.error.js";
import { sendSuccess } from "../../lib/response.js";
import { getMembershipOrThrow } from "../memberships/membership.guard.js";
import { membershipRepository } from "../memberships/membership.repository.js";
import { assistantChatRepository, type ChatOwner } from "./assistant-chats.repository.js";
import type { AssistantChatParams, SaveAssistantChatInput } from "./assistant.validator.js";

/*
 * Saved conversations with the assistant. They are private: every route works only on the
 * caller's own chats, and someone else's is answered like one that does not exist.
 */

/** The caller, once they are known to be a member of the workspace. */
async function ownerOf(req: Request, res: Response): Promise<ChatOwner> {
  if (!req.user) {
    throw new UnauthorizedError("User is not authenticated");
  }
  const { workspaceId } = res.locals.params as { workspaceId: string };
  await getMembershipOrThrow(membershipRepository, workspaceId, req.user.id);
  return { workspaceId, userId: req.user.id };
}

const chatIdOf = (res: Response) => (res.locals.params as AssistantChatParams).chatId;

/** GET /api/workspaces/:workspaceId/assistant/chats: without the messages, newest first. */
export async function listChats(req: Request, res: Response): Promise<void> {
  sendSuccess(res, await assistantChatRepository.list(await ownerOf(req, res)));
}

/** GET /api/workspaces/:workspaceId/assistant/chats/:chatId */
export async function getChat(req: Request, res: Response): Promise<void> {
  const chat = await assistantChatRepository.find(chatIdOf(res), await ownerOf(req, res));
  if (!chat) throw new NotFoundError("Chat not found");
  sendSuccess(res, chat);
}

/** PUT /api/workspaces/:workspaceId/assistant/chats/:chatId: the whole chat as it is now. */
export async function saveChat(req: Request, res: Response): Promise<void> {
  const owner = await ownerOf(req, res);
  const chat = res.locals.body as SaveAssistantChatInput;
  const revision = await assistantChatRepository.save(chatIdOf(res), owner, chat);
  if (revision === null) {
    throw new ConflictError("This chat was changed or deleted somewhere else");
  }
  sendSuccess(res, { revision });
}

/** DELETE /api/workspaces/:workspaceId/assistant/chats/:chatId */
export async function deleteChat(req: Request, res: Response): Promise<void> {
  await assistantChatRepository.remove(chatIdOf(res), await ownerOf(req, res));
  res.status(204).end();
}

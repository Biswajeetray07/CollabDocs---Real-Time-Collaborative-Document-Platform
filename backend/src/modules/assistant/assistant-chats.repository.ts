import { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import type { SaveAssistantChatInput } from "./assistant.validator.js";

/** Chats listed in the history, newest first. */
const MAX_LISTED = 100;

/** Whose chats, and where. Part of every query: nobody reads another user's chat. */
export interface ChatOwner {
  workspaceId: string;
  userId: string;
}

/**
 * PostgreSQL refuses NUL characters in text, and also halves of an emoji in JSON. Both turn up in
 * text pasted from PDFs or cut to a length.
 */
const storableText = (text: string) => text.replaceAll("\0", "").replace(/\p{Surrogate}/gu, "");

function storable(messages: SaveAssistantChatInput["messages"]): Prisma.InputJsonValue {
  const json = JSON.stringify(messages, (_key, value: unknown) =>
    typeof value === "string" ? storableText(value) : value,
  );
  return JSON.parse(json) as Prisma.InputJsonValue;
}

export class AssistantChatRepository {
  list(owner: ChatOwner) {
    return prisma.assistantChat.findMany({
      where: { userId: owner.userId, workspaceId: owner.workspaceId },
      orderBy: { updatedAt: "desc" },
      take: MAX_LISTED,
      select: { id: true, title: true, updatedAt: true },
    });
  }

  find(id: string, owner: ChatOwner) {
    return prisma.assistantChat.findFirst({
      where: { id, userId: owner.userId, workspaceId: owner.workspaceId },
      select: { id: true, title: true, messages: true, revision: true },
    });
  }

  /**
   * Creates the chat (revision 0) or replaces its messages. Returns the new revision, or null if
   * it was saved or deleted by another tab since.
   */
  async save(id: string, owner: ChatOwner, chat: SaveAssistantChatInput): Promise<number | null> {
    const { revision } = chat;
    const title = storableText(chat.title);
    const messages = storable(chat.messages);

    if (revision > 0) {
      const { count } = await prisma.assistantChat.updateMany({
        where: { id, userId: owner.userId, workspaceId: owner.workspaceId, revision },
        data: { title, messages, revision: revision + 1 },
      });
      return count === 1 ? revision + 1 : null;
    }

    try {
      await prisma.assistantChat.create({
        data: { id, userId: owner.userId, workspaceId: owner.workspaceId, title, messages },
      });
      return 1;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
        return null;
      }
      throw error;
    }
  }

  async remove(id: string, owner: ChatOwner): Promise<void> {
    await prisma.assistantChat.deleteMany({
      where: { id, userId: owner.userId, workspaceId: owner.workspaceId },
    });
  }
}

export const assistantChatRepository = new AssistantChatRepository();

import { prisma } from "../../lib/prisma.js";
import type {
  Prisma,
  WorkspaceChat,
  WorkspaceChatReadState,
} from "../../generated/prisma/client.js";
import {
  CHAT_MESSAGE_SELECT_PRISMA,
  type RawChatMessageWithRelations,
} from "./workspace-chat.dto.js";
import type { ValidatedChatCursor } from "./workspace-chat.pagination.js";

// ─── Input & Return Type Definitions ─────────────────────────────────────────

export interface CreateMessageData {
  chatId: string;
  senderId: string;
  content: string;
  documentId?: string | null;
  replyToMessageId?: string | null;
}

export interface ListMessagesOptions {
  limit?: number;
  cursor?: ValidatedChatCursor | null;
}

export interface ListMessagesResult {
  items: RawChatMessageWithRelations[];
  hasMore: boolean;
  nextCursor: ValidatedChatCursor | null;
}

export interface AdvanceReadCursorData {
  chatId: string;
  userId: string;
  messageId: string;
  messageCreatedAt: Date;
}

export type SoftDeleteMessageResult =
  | { status: "NEWLY_DELETED"; message: RawChatMessageWithRelations }
  | { status: "ALREADY_DELETED"; message: RawChatMessageWithRelations }
  | { status: "NOT_FOUND" };

// ─── Repository Implementation ───────────────────────────────────────────────

export class WorkspaceChatRepository {
  // ─── WorkspaceChat ─────────────────────────────────────────────────────────

  /**
   * Finds a workspace chat room by workspaceId.
   */
  async findChatByWorkspaceId(
    workspaceId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<WorkspaceChat | null> {
    return client.workspaceChat.findUnique({
      where: { workspaceId },
    });
  }

  /**
   * Lazily finds or creates the workspace chat room.
   *
   * Transaction & Concurrency Safety:
   * Uses Prisma's `createMany({ skipDuplicates: true })` followed by `findChatByWorkspaceId`.
   * In PostgreSQL, `createMany` with `skipDuplicates: true` emits `INSERT ... ON CONFLICT DO NOTHING`.
   * Unlike `upsert` or `create`, PostgreSQL resolves unique constraint collisions
   * natively inside the engine without throwing error 23505 (unique_violation).
   * This guarantees that interactive Prisma transactions are NOT marked as aborted,
   * allowing the subsequent `findChatByWorkspaceId` query to safely execute on the exact
   * same transaction client or root Prisma client.
   */
  async getOrCreateChat(
    workspaceId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<WorkspaceChat> {
    await client.workspaceChat.createMany({
      data: { workspaceId },
      skipDuplicates: true,
    });

    const chat = await this.findChatByWorkspaceId(workspaceId, client);
    if (!chat) {
      throw new Error(
        `Failed to retrieve or create workspace chat for workspace ${workspaceId}`,
      );
    }

    return chat;
  }

  // ─── WorkspaceChatMessage ──────────────────────────────────────────────────

  /**
   * Persists a new message in the chat room.
   * Uses CHAT_MESSAGE_SELECT_PRISMA to selectively project sender, document, and reply.
   */
  async createMessage(
    data: CreateMessageData,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<RawChatMessageWithRelations> {
    return client.workspaceChatMessage.create({
      data: {
        chatId: data.chatId,
        senderId: data.senderId,
        content: data.content,
        documentId: data.documentId ?? null,
        replyToMessageId: data.replyToMessageId ?? null,
      },
      select: CHAT_MESSAGE_SELECT_PRISMA,
    });
  }

  /**
   * Finds a message by ID scoped strictly to its chatId.
   */
  async findMessageById(
    chatId: string,
    messageId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<RawChatMessageWithRelations | null> {
    return client.workspaceChatMessage.findFirst({
      where: {
        id: messageId,
        chatId,
      },
      select: CHAT_MESSAGE_SELECT_PRISMA,
    });
  }

  /**
   * Retrieves keyset-paginated messages using the composite index (chatId, createdAt DESC, id DESC).
   * Fetches limit + 1 records in descending order to detect hasMore and establish nextCursor,
   * then reverses the returned page in memory to display messages in chronological ascending order.
   * Page size defaults to 30, is defensively enforced as an integer, and is bounded between 1 and 50.
   */
  async findMessages(
    chatId: string,
    options: ListMessagesOptions,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<ListMessagesResult> {
    const rawLimit =
      typeof options?.limit === "number" && Number.isFinite(options.limit)
        ? Math.trunc(options.limit)
        : 30;
    const limit = Math.min(Math.max(rawLimit, 1), 50);
    const cursor = options?.cursor;

    const records = await client.workspaceChatMessage.findMany({
      where: {
        chatId,
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                {
                  createdAt: cursor.createdAt,
                  id: { lt: cursor.id },
                },
              ],
            }
          : {}),
      },
      orderBy: [
        { createdAt: "desc" },
        { id: "desc" },
      ],
      take: limit + 1,
      select: CHAT_MESSAGE_SELECT_PRISMA,
    });

    const hasMore = records.length > limit;
    const items = hasMore ? records.slice(0, limit) : records;

    const nextCursor: ValidatedChatCursor | null =
      hasMore && items.length > 0
        ? {
            createdAt: items[items.length - 1].createdAt,
            id: items[items.length - 1].id,
          }
        : null;

    // Invert descending database slice to chronological ascending order for display
    items.reverse();

    return {
      items,
      hasMore,
      nextCursor,
    };
  }

  /**
   * Soft-deletes a message scoped by both chatId and messageId.
   * Scrubs content to "" and sets deletedAt only if the message is currently active.
   * Preserves existing deletedAt on repeated deletion.
   * Returns a discriminated result: NEWLY_DELETED, ALREADY_DELETED, or NOT_FOUND.
   */
  async softDeleteMessage(
    chatId: string,
    messageId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<SoftDeleteMessageResult> {
    // 1. Attempt atomic update only if message is active and scoped to this chat
    const updateResult = await client.workspaceChatMessage.updateMany({
      where: {
        id: messageId,
        chatId,
        deletedAt: null,
      },
      data: {
        deletedAt: new Date(),
        content: "",
      },
    });

    // 2. Fetch the message scoped to this chat
    const message = await client.workspaceChatMessage.findFirst({
      where: {
        id: messageId,
        chatId,
      },
      select: CHAT_MESSAGE_SELECT_PRISMA,
    });

    if (!message) {
      return { status: "NOT_FOUND" };
    }

    if (updateResult.count > 0) {
      return { status: "NEWLY_DELETED", message };
    }

    return { status: "ALREADY_DELETED", message };
  }

  // ─── WorkspaceChatReadState ────────────────────────────────────────────────

  /**
   * Finds a user's read state record for a chat room.
   */
  async findReadState(
    chatId: string,
    userId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<WorkspaceChatReadState | null> {
    return client.workspaceChatReadState.findUnique({
      where: {
        chatId_userId: { chatId, userId },
      },
    });
  }

  /**
   * Monotonically advances the user's read cursor.
   * Executes consistency check, row guarantee, conditional update, and read within
   * a single atomic transaction. Fails if existing state is partially populated.
   */
  async advanceReadCursor(
    data: AdvanceReadCursorData,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<WorkspaceChatReadState> {
    const execute = async (
      tx: Prisma.TransactionClient,
    ): Promise<WorkspaceChatReadState> => {
      const { chatId, userId, messageId, messageCreatedAt } = data;

      // 1. Check existing-state consistency
      const existing = await tx.workspaceChatReadState.findUnique({
        where: { chatId_userId: { chatId, userId } },
      });

      if (existing) {
        const isPartiallyPopulated =
          (existing.lastReadAt === null) !==
          (existing.lastReadMessageId === null);
        if (isPartiallyPopulated) {
          throw new Error(
            "Inconsistent read state detected: lastReadAt and lastReadMessageId must both be null or both populated",
          );
        }
      }

      // 2. Ensure row exists via idempotent upsert
      await tx.workspaceChatReadState.upsert({
        where: {
          chatId_userId: { chatId, userId },
        },
        create: {
          chatId,
          userId,
          lastReadMessageId: messageId,
          lastReadAt: messageCreatedAt,
        },
        update: {},
      });

      // 3. Conditionally advance cursor if and only if incoming (createdAt, id) > current
      await tx.workspaceChatReadState.updateMany({
        where: {
          chatId,
          userId,
          OR: [
            { lastReadAt: null },
            { lastReadAt: { lt: messageCreatedAt } },
            {
              lastReadAt: messageCreatedAt,
              lastReadMessageId: { lt: messageId },
            },
          ],
        },
        data: {
          lastReadMessageId: messageId,
          lastReadAt: messageCreatedAt,
        },
      });

      // 4. Return authoritative row
      return (await tx.workspaceChatReadState.findUnique({
        where: {
          chatId_userId: { chatId, userId },
        },
      }))!;
    };

    // If an active transaction client was provided, use it; otherwise wrap in an atomic transaction
    if ("$transaction" in client && typeof client.$transaction === "function") {
      return (client as typeof prisma).$transaction((tx) => execute(tx));
    }

    return execute(client as Prisma.TransactionClient);
  }

  /**
   * Counts unread messages newer than (lastReadAt, lastReadMessageId).
   * Excludes messages sent by the current user and soft-deleted messages.
   * Includes messages whose sender account was deleted (senderId is null).
   * Messages from before the user joined (joinedAt) never count: they can be read, but they
   * are not news.
   * If both cursor fields are null, counts every such message since the user joined.
   * Throws an error if read state is partially populated.
   */
  async countUnreadMessages(
    chatId: string,
    userId: string,
    lastReadAt: Date | null,
    lastReadMessageId: string | null,
    joinedAt: Date,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<number> {
    // Invariant check: both must be null OR both must be populated
    if ((lastReadAt === null) !== (lastReadMessageId === null)) {
      throw new Error(
        "Inconsistent read state detected: lastReadAt and lastReadMessageId must both be null or both populated",
      );
    }

    const hasReadPosition = lastReadAt !== null && lastReadMessageId !== null;

    return client.workspaceChatMessage.count({
      where: {
        chatId,
        deletedAt: null, // Exclude soft-deleted messages
        createdAt: { gte: joinedAt },
        OR: [
          { senderId: null }, // Include messages from deleted user accounts
          { senderId: { not: userId } }, // Exclude messages sent by the actor
        ],
        ...(hasReadPosition
          ? {
              AND: [
                {
                  OR: [
                    { createdAt: { gt: lastReadAt } },
                    {
                      createdAt: lastReadAt,
                      id: { gt: lastReadMessageId },
                    },
                  ],
                },
              ],
            }
          : {}),
      },
    });
  }
}

export const workspaceChatRepository = new WorkspaceChatRepository();


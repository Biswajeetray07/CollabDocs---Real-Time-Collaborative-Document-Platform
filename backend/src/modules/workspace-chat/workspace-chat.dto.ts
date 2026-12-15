import type {
  WorkspaceChat,
  WorkspaceChatReadState,
  Prisma,
} from "../../generated/prisma/client.js";

// ─── Constants ───────────────────────────────────────────────────────────────

export const DELETED_MESSAGE_PLACEHOLDER = "[This message was deleted]";

// ─── Prisma Projections ──────────────────────────────────────────────────────

/**
 * Selective Prisma projection for chat messages.
 * Prevents over-fetching and strictly excludes sensitive data (e.g., user email, passwordHash).
 */
export const CHAT_MESSAGE_SELECT_PRISMA = {
  id: true,
  chatId: true,
  senderId: true,
  content: true,
  documentId: true,
  replyToMessageId: true,
  deletedAt: true,
  createdAt: true,
  updatedAt: true,
  sender: {
    select: {
      id: true,
      name: true,
    },
  },
  document: {
    select: {
      id: true,
      name: true,
    },
  },
  replyToMessage: {
    select: {
      id: true,
      content: true,
      deletedAt: true,
      sender: {
        select: {
          id: true,
          name: true,
        },
      },
    },
  },
} as const satisfies Prisma.WorkspaceChatMessageSelect;

/**
 * Strongly-typed database record of a WorkspaceChatMessage with relations selected.
 */
export type RawChatMessageWithRelations = Prisma.WorkspaceChatMessageGetPayload<{
  select: typeof CHAT_MESSAGE_SELECT_PRISMA;
}>;

// ─── Sub-Entity DTOs ─────────────────────────────────────────────────────────

/**
 * Public sender profile embedded in chat messages.
 * NOTE: Excludes email to preserve privacy.
 * NOTE: Excludes avatar because the User model does not possess an avatar column.
 */
export interface ChatMessageSenderDTO {
  id: string;
  name: string | null;
}

/**
 * Minimal referenced document metadata.
 */
export interface ChatMessageDocumentDTO {
  id: string;
  name: string;
}

/**
 * Lightweight snapshot of a parent message in reply threads.
 */
export interface ChatMessageReplyPreviewDTO {
  id: string;
  content: string; // Masked to "[This message was deleted]" if original was deleted
  isDeleted: boolean;
  sender: ChatMessageSenderDTO | null; // null if sender user account was deleted
}

// ─── Primary Entity DTOs ─────────────────────────────────────────────────────

/**
 * Public workspace chat room contract.
 */
export interface WorkspaceChatDTO {
  id: string;
  workspaceId: string;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Public workspace chat message contract.
 */
export interface WorkspaceChatMessageDTO {
  id: string;
  chatId: string;
  sender: ChatMessageSenderDTO | null; // null if user account was deleted (onDelete: SetNull)
  content: string; // Masked to "[This message was deleted]" if isDeleted is true
  isDeleted: boolean;
  deletedAt: Date | null;
  document: ChatMessageDocumentDTO | null;
  replyTo: ChatMessageReplyPreviewDTO | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Public read cursor contract.
 */
export interface WorkspaceChatReadStateDTO {
  id: string;
  chatId: string;
  userId: string;
  lastReadMessageId: string | null;
  lastReadAt: Date | null;
  updatedAt: Date;
}

/**
 * Unread message summary contract.
 */
export interface WorkspaceChatUnreadDTO {
  chatId: string;
  unreadCount: number;
  hasUnread: boolean;
}

/**
 * Keyset-paginated message list with opaque Base64URL cursor.
 */
export interface PaginatedWorkspaceChatMessagesDTO {
  messages: WorkspaceChatMessageDTO[];
  hasMore: boolean;
  nextCursor: string | null;
}

// ─── DTO Mapping Functions ───────────────────────────────────────────────────

/**
 * Transforms a raw WorkspaceChat record into a public WorkspaceChatDTO.
 */
export function toWorkspaceChatDTO(chat: WorkspaceChat): WorkspaceChatDTO {
  return {
    id: chat.id,
    workspaceId: chat.workspaceId,
    createdAt: chat.createdAt,
    updatedAt: chat.updatedAt,
  };
}

/**
 * Transforms a raw message record with relations into a safe WorkspaceChatMessageDTO.
 * Scrubs deleted message content and formats reply/document previews.
 *
 * API-05: a deleted message exposes no references either: `document` and `replyTo` are null,
 * because the stored `documentId` / `replyToMessageId` are kept on soft delete (also on rows
 * deleted before this change). The fields stay present so the response shape is unchanged.
 */
export function toChatMessageDTO(
  message: RawChatMessageWithRelations,
): WorkspaceChatMessageDTO {
  const isDeleted = message.deletedAt !== null;

  let replyTo: ChatMessageReplyPreviewDTO | null = null;
  if (message.replyToMessage && !isDeleted) {
    const parentIsDeleted = message.replyToMessage.deletedAt !== null;
    replyTo = {
      id: message.replyToMessage.id,
      content: parentIsDeleted
        ? DELETED_MESSAGE_PLACEHOLDER
        : message.replyToMessage.content,
      isDeleted: parentIsDeleted,
      sender: message.replyToMessage.sender
        ? {
            id: message.replyToMessage.sender.id,
            name: message.replyToMessage.sender.name,
          }
        : null,
    };
  }

  return {
    id: message.id,
    chatId: message.chatId,
    sender: message.sender
      ? {
          id: message.sender.id,
          name: message.sender.name,
        }
      : null,
    content: isDeleted ? DELETED_MESSAGE_PLACEHOLDER : message.content,
    isDeleted,
    deletedAt: message.deletedAt,
    document: message.document && !isDeleted
      ? {
          id: message.document.id,
          name: message.document.name,
        }
      : null,
    replyTo,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
  };
}

/**
 * Transforms an array of raw message records into public WorkspaceChatMessageDTOs.
 */
export function toChatMessageListDTO(
  messages: RawChatMessageWithRelations[],
): WorkspaceChatMessageDTO[] {
  return messages.map(toChatMessageDTO);
}

/**
 * Transforms a raw WorkspaceChatReadState record into a public WorkspaceChatReadStateDTO.
 */
export function toWorkspaceChatReadStateDTO(
  readState: WorkspaceChatReadState,
): WorkspaceChatReadStateDTO {
  return {
    id: readState.id,
    chatId: readState.chatId,
    userId: readState.userId,
    lastReadMessageId: readState.lastReadMessageId,
    lastReadAt: readState.lastReadAt,
    updatedAt: readState.updatedAt,
  };
}

/**
 * Transforms an unread count integer into a public WorkspaceChatUnreadDTO.
 */
export function toWorkspaceChatUnreadDTO(
  chatId: string,
  unreadCount: number,
): WorkspaceChatUnreadDTO {
  return {
    chatId,
    unreadCount,
    hasUnread: unreadCount > 0,
  };
}


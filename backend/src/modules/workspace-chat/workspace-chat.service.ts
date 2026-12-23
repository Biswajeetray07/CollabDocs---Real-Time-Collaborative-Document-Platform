import { prisma } from "../../lib/prisma.js";
import { workspaceChatRepository,type WorkspaceChatRepository } from "./workspace-chat.repository.js";
import { membershipRepository, type MembershipRepository } from "../memberships/membership.repository.js";
import { getMembershipOrThrow } from "../memberships/membership.guard.js";
import { documentAccessService, type DocumentAccessService } from "../document-access/document-access.service.js";
import { toWorkspaceChatDTO, toChatMessageDTO, toChatMessageListDTO, toWorkspaceChatReadStateDTO, toWorkspaceChatUnreadDTO, type WorkspaceChatDTO, type WorkspaceChatMessageDTO, type WorkspaceChatReadStateDTO, type WorkspaceChatUnreadDTO, type PaginatedWorkspaceChatMessagesDTO,} from "./workspace-chat.dto.js";
import { decodeChatCursor, encodeChatCursor, type ValidatedChatCursor, } from "./workspace-chat.pagination.js";
import { BadRequestError, ForbiddenError, NotFoundError, } from "../../errors/app.error.js";
import {
  workspaceChatEmitter,
  type WorkspaceChatEmitterInterface,
} from "./workspace-chat.emitter.js";
// MAINT-03: inputs arrive already validated by the route schemas (content trimmed, 1–5000
// characters; IDs are UUIDs), so the service uses the validator's output types and does not
// re-check them.
import type {
  GetMessagesQueryInput,
  SendMessageInput,
} from "./workspace-chat.validator.js";

// ─── Service Implementation ──────────────────────────────────────────────────

export class WorkspaceChatService {
  constructor(
    private readonly chatRepo: WorkspaceChatRepository = workspaceChatRepository,
    private readonly membershipRepo: MembershipRepository = membershipRepository,
    private readonly docAccessService: DocumentAccessService = documentAccessService,
    private readonly db: typeof prisma = prisma,
    private readonly emitter: WorkspaceChatEmitterInterface = workspaceChatEmitter,
  ) {}

  /** Actor's membership, or 404 "Workspace not found" (anti-enumeration). MAINT-02. */
  private requireMembership(workspaceId: string, actorUserId: string) {
    return getMembershipOrThrow(this.membershipRepo, workspaceId, actorUserId, this.db);
  }

  /**
   * Retrieves the workspace chat room, lazily initializing it if it does not yet exist.
   */
  async getChat(
    workspaceId: string,
    actorUserId: string,
  ): Promise<WorkspaceChatDTO> {
    await this.requireMembership(workspaceId, actorUserId);
    const chat = await this.chatRepo.getOrCreateChat(workspaceId);
    return toWorkspaceChatDTO(chat);
  }

  /**
   * Retrieves keyset-paginated message history for the workspace chat room.
   */
  async getMessages(
    workspaceId: string,
    actorUserId: string,
    query: GetMessagesQueryInput,
  ): Promise<PaginatedWorkspaceChatMessagesDTO> {
    await this.requireMembership(workspaceId, actorUserId);
    const chat = await this.chatRepo.getOrCreateChat(workspaceId);

    let cursor: ValidatedChatCursor | null = null;
    if (query.cursor) {
      cursor = decodeChatCursor(query.cursor);
    }

    const result = await this.chatRepo.findMessages(chat.id, {
      limit: query.limit,
      cursor,
    });

    const nextCursor = result.nextCursor
      ? encodeChatCursor(result.nextCursor)
      : null;

    return {
      messages: toChatMessageListDTO(result.items),
      hasMore: result.hasMore,
      nextCursor,
    };
  }

  /**
   * Persists and returns a new workspace chat message.
   */
  async sendMessage(
    workspaceId: string,
    actorUserId: string,
    input: SendMessageInput,
  ): Promise<WorkspaceChatMessageDTO> {
    await this.requireMembership(workspaceId, actorUserId);
    const chat = await this.chatRepo.getOrCreateChat(workspaceId);

    // 1. Document reference validation (must be in workspace and actor must have read access)
    const documentId = input.documentId ?? null;
    if (documentId) {
      const access = await this.docAccessService.resolveDocumentAccess(
        workspaceId,
        documentId,
        actorUserId,
      );

      if (!access.canRead) {
        throw new ForbiddenError(
          "You do not have permission to access this document",
        );
      }
    }

    // 2. Reply reference validation (must belong to same chat, disallow self-replies)
    const replyToMessageId = input.replyToMessageId ?? null;
    if (replyToMessageId) {
      const parentMessage = await this.chatRepo.findMessageById(
        chat.id,
        replyToMessageId,
      );

      if (!parentMessage) {
        throw new NotFoundError("Reply target message not found");
      }

      if (parentMessage.senderId === actorUserId) {
        throw new BadRequestError("You cannot reply to your own message");
      }
    }

    // 3. Persist message with actorUserId as senderId
    const createdMessage = await this.chatRepo.createMessage({
      chatId: chat.id,
      senderId: actorUserId,
      content: input.content,
      documentId,
      replyToMessageId,
    });

    const dto = toChatMessageDTO(createdMessage);

    // 4. Emit real-time broadcast to the canonical workspace room
    this.emitter.emitMessageCreated(workspaceId, dto);

    return dto;
  }

  /**
   * Soft-deletes a chat message with role-based authorization and idempotent behavior.
   */
  async deleteMessage(
    workspaceId: string,
    messageId: string,
    actorUserId: string,
  ): Promise<WorkspaceChatMessageDTO> {
    const actorMembership = await this.requireMembership(workspaceId, actorUserId);
    const chat = await this.chatRepo.getOrCreateChat(workspaceId);

    const message = await this.chatRepo.findMessageById(chat.id, messageId);
    if (!message) {
      throw new NotFoundError("Message not found");
    }

    const isAuthor = message.senderId === actorUserId;
    const isPrivileged =
      actorMembership.role === "OWNER" || actorMembership.role === "ADMIN";

    if (!isAuthor && !isPrivileged) {
      throw new ForbiddenError(
        "You do not have permission to delete this message",
      );
    }

    const result = await this.chatRepo.softDeleteMessage(chat.id, messageId);
    if (result.status === "NOT_FOUND") {
      throw new NotFoundError("Message not found");
    }

    const dto = toChatMessageDTO(result.message);

    // Emit real-time broadcast only if message was newly deleted
    if (result.status === "NEWLY_DELETED") {
      this.emitter.emitMessageDeleted(workspaceId, chat.id, messageId, dto);
    }

    return dto;
  }

  /**
   * Atomically advances the user's read cursor using verified database timestamps.
   */
  async advanceReadCursor(
    workspaceId: string,
    actorUserId: string,
    messageId: string,
  ): Promise<WorkspaceChatReadStateDTO> {
    await this.requireMembership(workspaceId, actorUserId);
    const chat = await this.chatRepo.getOrCreateChat(workspaceId);

    const readState = await this.db.$transaction(async (tx) => {
      // 1. Retrieve the message scoped to this chat
      const message = await this.chatRepo.findMessageById(
        chat.id,
        messageId,
        tx,
      );
      if (!message) {
        throw new NotFoundError("Message not found");
      }

      // 2. Reject soft-deleted messages
      if (message.deletedAt !== null) {
        throw new BadRequestError(
          "Cannot advance read cursor to a deleted message",
        );
      }

      // 3. Derive createdAt from the database
      const messageCreatedAt = message.createdAt;

      // 4. Advance cursor monotonically through the repository
      return this.chatRepo.advanceReadCursor(
        {
          chatId: chat.id,
          userId: actorUserId,
          messageId: message.id,
          messageCreatedAt,
        },
        tx,
      );
    });

    return toWorkspaceChatReadStateDTO(readState);
  }

  /**
   * Calculates unread message count for the authenticated actor in the workspace chat room.
   */
  async getUnreadCount(
    workspaceId: string,
    actorUserId: string,
  ): Promise<WorkspaceChatUnreadDTO> {
    const membership = await this.requireMembership(workspaceId, actorUserId);
    const chat = await this.chatRepo.getOrCreateChat(workspaceId);

    const readState = await this.chatRepo.findReadState(chat.id, actorUserId);

    const lastReadAt = readState?.lastReadAt ?? null;
    const lastReadMessageId = readState?.lastReadMessageId ?? null;

    const unreadCount = await this.chatRepo.countUnreadMessages(
      chat.id,
      actorUserId,
      lastReadAt,
      lastReadMessageId,
      membership.createdAt,
    );

    return toWorkspaceChatUnreadDTO(chat.id, unreadCount);
  }
}

export const workspaceChatService = new WorkspaceChatService();


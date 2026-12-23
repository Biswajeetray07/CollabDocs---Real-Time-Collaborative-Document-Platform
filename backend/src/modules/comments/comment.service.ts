import { prisma } from "../../lib/prisma.js";
import {
  commentRepository,
  CommentRepository,
  MAX_REPLIES_PER_THREAD,
} from "./comment.repository.js";
import { documentRepository, DocumentRepository } from "../documents/document.repository.js";
import { documentAccessService, DocumentAccessService } from "../document-access/document-access.service.js";
import { NotFoundError, ForbiddenError, BadRequestError } from "../../errors/app.error.js";
import { Prisma, ActivityEventType } from "../../generated/prisma/client.js";
import { activityRecorder } from "../activity/activity.recorder.js";

/** Comment text kept in the activity feed: enough to recognise it, not the whole thing. */
const ACTIVITY_EXCERPT_LENGTH = 140;
import {
  toCommentDTO,
  toCommentThreadDTO,
  toPaginatedCommentsDTO,
  type CommentDTO,
  type OpenThreadsDTO,
  type PaginatedCommentsDTO,
  type PaginatedThreadsDTO,
} from "./comment.dto.js";
import type {
  CreateCommentInput,
  GetCommentsQuery,
  GetOpenThreadsQuery,
  ResolveCommentInput,
  UpdateCommentInput,
} from "./comment.validator.js";
import { decodeCommentCursor, encodeCommentCursor } from "./comment.pagination.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";
import { commentReplyNotifier, type CommentReplyNotifier } from "./comment.reply-notifier.js";
import type { NotificationRecordWithActor } from "../notifications/notification.repository.js";

/**
 * Comment listing input. The validated HTTP query (GetCommentsQuery) satisfies it; `limit` and
 * `cursor` are optional for direct callers (the repository applies the default limit of 20).
 */
export interface ListCommentsQuery {
  targetType: GetCommentsQuery["targetType"];
  targetId: string;
  limit?: number;
  cursor?: string;
}

export class CommentService {
  constructor(
    private readonly commentRepo: CommentRepository = commentRepository,
    private readonly docRepo: DocumentRepository = documentRepository,
    private readonly docAccessService: DocumentAccessService = documentAccessService,
    private readonly replyNotifier: CommentReplyNotifier = commentReplyNotifier,
  ) {}

  /**
   * Creates a comment on a document.
   *
   * DATA-08: comments have no FK to documents, so the document row is locked FOR KEY SHARE
   * for the whole transaction (lock → authorization → insert). Document, folder and workspace
   * deletion all lock or delete the document row before their comment cleanup statement, so
   * either this transaction commits first and the cleanup removes the comment, or the
   * deletion commits first and this lock finds no row (404). No orphan can survive.
   */
  async createComment(
    authorId: string,
    input: CreateCommentInput,
  ): Promise<CommentDTO> {
    if (input.targetType !== "DOCUMENT") {
      throw new BadRequestError(`Unsupported target type: ${input.targetType}`);
    }

    // The document's workspace, for the activity feed after the commit
    let workspaceId = null as string | null;
    // A reply's notifications, pushed to their recipients after the commit
    let replyNotifications: NotificationRecordWithActor[] = [];

    const comment = await prisma.$transaction(
      async (tx) => {
        // 1. Membership-scoped lookup and lock in one statement. SEC-08: a missing document and
        //    a document in another workspace both yield the same 404, and non-members never
        //    take a lock.
        const document = await this.docRepo.lockByIdForMemberForKeyShare(
          input.targetId,
          authorId,
          tx,
        );
        if (!document) {
          throw new NotFoundError("Document not found");
        }
        workspaceId = document.workspaceId;

        // 2. Effective access, read inside the transaction while the document is pinned
        const access = await this.docAccessService.resolveDocumentAccess(
          document.workspaceId,
          input.targetId,
          authorId,
          tx,
        );

        if (!access.canComment) {
          throw new ForbiddenError(
            "You do not have permission to comment on this document",
          );
        }

        // 3. A reply joins an open conversation on the same document
        if (input.parentId !== undefined) {
          await this.assertCanReply(input.parentId, input.targetId, tx);
        }

        // 4. Insert while the lock is still held
        let created: Awaited<ReturnType<CommentRepository["create"]>>;
        try {
          created = await this.commentRepo.create(
            {
              content: input.content,
              authorId,
              targetType: input.targetType,
              targetId: input.targetId,
              ...(input.anchor ? { anchor: input.anchor, quote: input.quote } : {}),
              ...(input.parentId !== undefined ? { parentId: input.parentId } : {}),
            },
            tx,
          );
        } catch (error) {
          // A reply whose conversation was deleted between the check and the insert (parent FK)
          throw input.parentId !== undefined ? this.missingParentAsNotFound(error) : error;
        }

        // 5. A reply tells the others in the conversation, in the same transaction
        if (input.parentId !== undefined) {
          replyNotifications = await this.replyNotifier.createInTransaction(tx, {
            threadId: input.parentId,
            commentId: created.id,
            authorId,
            documentId: input.targetId,
            workspaceId: document.workspaceId,
            content: input.content,
          });
        }

        return created;
      },
      {
        maxWait: 10000,
        timeout: 10000,
      },
    );

    const dto = toCommentDTO(comment);
    // Post-commit: everyone with the document open sees the comment at once
    collaborationHooks.commentChanged(input.targetId, { type: "created", comment: dto });
    this.replyNotifier.emit(replyNotifications);

    if (workspaceId) {
      const text = input.content.trim();
      await activityRecorder.record({
        workspaceId,
        actorId: authorId,
        type: ActivityEventType.COMMENT_ADDED,
        documentId: input.targetId,
        data: {
          commentId: dto.id,
          // The conversation it belongs to (itself when it starts one), so the feed can open it
          threadId: input.parentId ?? dto.id,
          excerpt:
            text.length > ACTIVITY_EXCERPT_LENGTH
              ? `${text.slice(0, ACTIVITY_EXCERPT_LENGTH)}…`
              : text,
        },
      });
    }
    return dto;
  }

  /**
   * Lists one page of a target's comments, newest first (API-03C).
   * Authorization is unchanged: membership-scoped document lookup (SEC-08 404), then canRead.
   * The cursor is decoded before any database access, so a malformed cursor is a 400.
   */
  async getComments(
    userId: string,
    query: ListCommentsQuery,
  ): Promise<PaginatedCommentsDTO> {
    const cursor =
      query.cursor !== undefined ? decodeCommentCursor(query.cursor) : null;

    await this.assertCanReadTarget(userId, query.targetType, query.targetId);

    const page = await this.commentRepo.findPageByTarget(
      query.targetType,
      query.targetId,
      { limit: query.limit, cursor },
    );

    return toPaginatedCommentsDTO(
      page.items,
      page.nextCursor ? encodeCommentCursor(page.nextCursor) : null,
      page.hasMore,
    );
  }

  /**
   * Every open conversation of a document, oldest first, each with its replies: what the
   * editor needs to show every highlight at once. Same authorization as getComments.
   */
  async getOpenThreads(userId: string, query: GetOpenThreadsQuery): Promise<OpenThreadsDTO> {
    await this.assertCanReadTarget(userId, query.targetType, query.targetId);

    const result = await this.commentRepo.findOpenThreads(query.targetType, query.targetId);
    return { threads: result.items.map(toCommentThreadDTO), hasMore: result.hasMore };
  }

  /** Resolved conversations, newest first, paged like getComments (cursor decoded first). */
  async getResolvedThreads(
    userId: string,
    query: ListCommentsQuery,
  ): Promise<PaginatedThreadsDTO> {
    const cursor =
      query.cursor !== undefined ? decodeCommentCursor(query.cursor) : null;

    await this.assertCanReadTarget(userId, query.targetType, query.targetId);

    const page = await this.commentRepo.findResolvedThreadsPage(
      query.targetType,
      query.targetId,
      { limit: query.limit, cursor },
    );

    return {
      items: page.items.map(toCommentThreadDTO),
      nextCursor: page.nextCursor ? encodeCommentCursor(page.nextCursor) : null,
      hasMore: page.hasMore,
    };
  }

  /**
   * Resolves or reopens a conversation (its first comment). Anyone who may comment on the
   * document may do either. Asking for the state it is already in changes nothing.
   */
  async resolveComment(
    commentId: string,
    userId: string,
    input: ResolveCommentInput,
  ): Promise<CommentDTO> {
    const comment = await this.commentRepo.findById(commentId);
    if (!comment) {
      throw new NotFoundError("Comment not found");
    }

    const document = await this.getCommentDocumentForMember(comment, userId);

    if (comment.parentId !== null) {
      throw new BadRequestError("Only a conversation can be resolved, not a reply");
    }

    const access = await this.docAccessService.resolveDocumentAccess(
      document.workspaceId,
      comment.targetId,
      userId,
    );

    if (!access.canComment) {
      throw new ForbiddenError(
        "You do not have permission to comment on this document",
      );
    }

    if ((comment.resolvedAt !== null) === input.resolved) {
      const current = await this.commentRepo.findByIdWithPeople(commentId);
      if (!current) {
        throw new NotFoundError("Comment not found");
      }
      return toCommentDTO(current);
    }

    let dto: CommentDTO;
    try {
      const updated = await this.commentRepo.setResolved(
        commentId,
        input.resolved ? userId : null,
      );
      dto = toCommentDTO(updated);
    } catch (error) {
      throw this.missingCommentAsNotFound(error);
    }
    collaborationHooks.commentChanged(comment.targetId, { type: "updated", comment: dto });
    return dto;
  }

  async updateComment(
    commentId: string,
    userId: string,
    input: UpdateCommentInput,
  ): Promise<CommentDTO> {
    const comment = await this.commentRepo.findById(commentId);
    if (!comment) {
      throw new NotFoundError("Comment not found");
    }

    const document = await this.getCommentDocumentForMember(comment, userId);

    if (comment.authorId !== userId) {
      throw new ForbiddenError("You do not have permission to edit this comment");
    }

    const access = await this.docAccessService.resolveDocumentAccess(
      document.workspaceId,
      comment.targetId,
      userId,
    );

    if (!access.canComment) {
      throw new ForbiddenError(
        "You do not have permission to comment on this document",
      );
    }

    let dto: CommentDTO;
    try {
      const updated = await this.commentRepo.update(commentId, input.content);
      dto = toCommentDTO(updated);
    } catch (error) {
      throw this.missingCommentAsNotFound(error);
    }
    collaborationHooks.commentChanged(comment.targetId, { type: "updated", comment: dto });
    return dto;
  }

  /**
   * Deletes a comment (a conversation's first comment takes its replies along). Authors delete
   * their own; workspace owners and admins may delete anyone's.
   */
  async deleteComment(
    commentId: string,
    userId: string,
  ): Promise<{ message: string }> {
    const comment = await this.commentRepo.findById(commentId);
    if (!comment) {
      throw new NotFoundError("Comment not found");
    }

    const document = await this.getCommentDocumentForMember(comment, userId);

    const access = await this.docAccessService.resolveDocumentAccess(
      document.workspaceId,
      comment.targetId,
      userId,
    );

    if (comment.authorId !== userId && !access.canManageAccess) {
      throw new ForbiddenError("You do not have permission to delete this comment");
    }

    if (!access.canComment) {
      throw new ForbiddenError(
        "You do not have permission to comment on this document",
      );
    }

    try {
      await this.commentRepo.delete(commentId);
    } catch (error) {
      throw this.missingCommentAsNotFound(error);
    }
    collaborationHooks.commentChanged(comment.targetId, { type: "deleted", commentId });
    return { message: "Comment deleted successfully" };
  }

  /**
   * REL-03: the comment can disappear between the initial lookup and the write (a concurrent
   * delete of the same comment, or document/folder/workspace deletion cleaning up its
   * comments). Prisma then raises P2025, which is reported as the existing "Comment not found".
   * Returns the error to throw: the NotFoundError for P2025, otherwise the original error.
   */
  private missingCommentAsNotFound(error: unknown): unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return new NotFoundError("Comment not found");
    }
    return error;
  }

  /**
   * SEC-08 + canRead for listings: a document outside the caller's workspaces looks
   * nonexistent (404); a member who may not read it gets 403.
   */
  private async assertCanReadTarget(
    userId: string,
    targetType: string,
    targetId: string,
  ): Promise<void> {
    if (targetType !== "DOCUMENT") {
      throw new BadRequestError(`Unsupported target type: ${targetType}`);
    }

    // SEC-08: membership-scoped, so a document in another workspace looks nonexistent
    const document = await this.docRepo.findByIdForMember(targetId, userId);
    if (!document) {
      throw new NotFoundError("Document not found");
    }

    const access = await this.docAccessService.resolveDocumentAccess(
      document.workspaceId,
      targetId,
      userId,
    );

    if (!access.canRead) {
      throw new ForbiddenError(
        "You do not have permission to view this document",
      );
    }
  }

  /**
   * A reply must join an open conversation (a first comment, not resolved) on the same
   * document, below the reply limit. A conversation on another document is reported like a
   * missing one, so comment IDs cannot be probed across documents. Runs inside the creating
   * transaction; the insert's foreign key then guards against the conversation vanishing.
   * The count check is not locked: two simultaneous replies may pass one over the limit, and
   * listings stay bounded regardless (they take at most MAX_REPLIES_PER_THREAD).
   */
  private async assertCanReply(
    parentId: string,
    documentId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const parent = await this.commentRepo.findById(parentId, tx);
    if (!parent || parent.targetType !== "DOCUMENT" || parent.targetId !== documentId) {
      throw new NotFoundError("Comment not found");
    }
    if (parent.parentId !== null) {
      throw new BadRequestError("You can only reply to a conversation, not to a reply");
    }
    if (parent.resolvedAt !== null) {
      throw new BadRequestError("Reopen the conversation to reply");
    }
    const replies = await this.commentRepo.countReplies(parentId, tx);
    if (replies >= MAX_REPLIES_PER_THREAD) {
      throw new BadRequestError(
        `A conversation can have at most ${MAX_REPLIES_PER_THREAD} replies`,
      );
    }
  }

  /** P2003 on create: the parent conversation was deleted meanwhile. */
  private missingParentAsNotFound(error: unknown): unknown {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2003"
    ) {
      return new NotFoundError("Comment not found");
    }
    return error;
  }

  /**
   * SEC-08: resolves a comment's target document only if the caller is a member of its
   * workspace, BEFORE authorship is checked. A comment the caller cannot reach (document
   * in another workspace, or document deleted) is reported exactly like a nonexistent
   * comment, so comment IDs cannot be probed by outsiders. Members who are not the author
   * still receive the existing 403 from the caller.
   */
  private async getCommentDocumentForMember(
    comment: { targetType: string; targetId: string },
    userId: string,
  ) {
    if (comment.targetType !== "DOCUMENT") {
      throw new BadRequestError(`Unsupported target type: ${comment.targetType}`);
    }

    const document = await this.docRepo.findByIdForMember(comment.targetId, userId);
    if (!document) {
      throw new NotFoundError("Comment not found");
    }

    return document;
  }
}

export const commentService = new CommentService();

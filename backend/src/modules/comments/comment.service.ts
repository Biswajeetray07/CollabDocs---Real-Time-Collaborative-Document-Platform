import { prisma } from "../../lib/prisma.js";
import { commentRepository, CommentRepository } from "./comment.repository.js";
import { documentRepository, DocumentRepository } from "../documents/document.repository.js";
import { documentAccessService, DocumentAccessService } from "../document-access/document-access.service.js";
import { NotFoundError, ForbiddenError, BadRequestError } from "../../errors/app.error.js";
import { Prisma, ActivityEventType } from "../../generated/prisma/client.js";
import { activityRecorder } from "../activity/activity.recorder.js";

/** Comment text kept in the activity feed: enough to recognise it, not the whole thing. */
const ACTIVITY_EXCERPT_LENGTH = 140;
import {
  toCommentDTO,
  toPaginatedCommentsDTO,
  type CommentDTO,
  type PaginatedCommentsDTO,
} from "./comment.dto.js";
import type { CreateCommentInput, GetCommentsQuery, UpdateCommentInput } from "./comment.validator.js";
import { decodeCommentCursor, encodeCommentCursor } from "./comment.pagination.js";
import { collaborationHooks } from "../collaboration/collab.hooks.js";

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

        // 3. Insert while the lock is still held
        return this.commentRepo.create(
          {
            content: input.content,
            authorId,
            targetType: input.targetType,
            targetId: input.targetId,
          },
          tx,
        );
      },
      {
        maxWait: 10000,
        timeout: 10000,
      },
    );

    const dto = toCommentDTO(comment);
    // Post-commit: everyone with the document open sees the comment at once
    collaborationHooks.commentChanged(input.targetId, { type: "created", comment: dto });

    if (workspaceId) {
      const text = input.content.trim();
      await activityRecorder.record({
        workspaceId,
        actorId: authorId,
        type: ActivityEventType.COMMENT_ADDED,
        documentId: input.targetId,
        data: {
          commentId: dto.id,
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

    if (query.targetType === "DOCUMENT") {
      // SEC-08: membership-scoped, so a document in another workspace looks nonexistent
      const document = await this.docRepo.findByIdForMember(query.targetId, userId);
      if (!document) {
        throw new NotFoundError("Document not found");
      }

      const access = await this.docAccessService.resolveDocumentAccess(
        document.workspaceId,
        query.targetId,
        userId,
      );

      if (!access.canRead) {
        throw new ForbiddenError(
          "You do not have permission to view this document",
        );
      }
    } else {
      throw new BadRequestError(`Unsupported target type: ${query.targetType}`);
    }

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

  async deleteComment(
    commentId: string,
    userId: string,
  ): Promise<{ message: string }> {
    const comment = await this.commentRepo.findById(commentId);
    if (!comment) {
      throw new NotFoundError("Comment not found");
    }

    const document = await this.getCommentDocumentForMember(comment, userId);

    if (comment.authorId !== userId) {
      throw new ForbiddenError("You do not have permission to delete this comment");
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

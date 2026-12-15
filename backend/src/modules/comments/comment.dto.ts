import type { Comment, CommentTargetType } from "../../generated/prisma/client.js";

export interface CommentDTO {
  id: string;
  content: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
  createdAt: Date;
  updatedAt: Date;
}

export function toCommentDTO(comment: Comment): CommentDTO {
  return {
    id: comment.id,
    content: comment.content,
    authorId: comment.authorId,
    targetType: comment.targetType,
    targetId: comment.targetId,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
  };
}

export function toCommentListDTO(comments: Comment[]): CommentDTO[] {
  return comments.map(toCommentDTO);
}

/**
 * API-03C: one page of comments, newest first. `nextCursor` is the opaque cursor for the
 * following page, or null on the last page.
 */
export interface PaginatedCommentsDTO {
  items: CommentDTO[];
  nextCursor: string | null;
  hasMore: boolean;
}

export function toPaginatedCommentsDTO(
  comments: Comment[],
  nextCursor: string | null,
  hasMore: boolean,
): PaginatedCommentsDTO {
  return {
    items: toCommentListDTO(comments),
    nextCursor,
    hasMore,
  };
}

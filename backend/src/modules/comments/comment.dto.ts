import type { CommentTargetType } from "../../generated/prisma/client.js";
import type { CommentThreadRecord, CommentWithAuthor } from "./comment.repository.js";

/** Someone shown with a comment, so clients need no member lookup. */
export interface CommentPersonDTO {
  id: string;
  name: string | null;
  email: string;
}

/** Where a line or selection comment sits (opaque positions, see the schema). */
export interface CommentAnchorDTO {
  start: string;
  end: string;
}

export interface CommentDTO {
  id: string;
  content: string;
  authorId: string;
  author: CommentPersonDTO;
  targetType: CommentTargetType;
  targetId: string;
  /** Line or selection comments; null on general comments and replies. */
  anchor: CommentAnchorDTO | null;
  /** The selected text when the conversation started. */
  quote: string | null;
  /** Replies: the conversation's first comment. */
  parentId: string | null;
  /** Conversations only, while resolved. resolvedBy is null if that account was deleted. */
  resolvedAt: Date | null;
  resolvedBy: CommentPersonDTO | null;
  /** When the text was last edited; null if never. */
  editedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** A conversation: its first comment plus the replies, oldest first. */
export interface CommentThreadDTO extends CommentDTO {
  replies: CommentDTO[];
}

function toPerson(person: { id: string; name: string | null; email: string }): CommentPersonDTO {
  return { id: person.id, name: person.name, email: person.email };
}

/** Stored anchors are written only through the validator; anything else reads as none. */
function toAnchor(value: unknown): CommentAnchorDTO | null {
  if (typeof value !== "object" || value === null) return null;
  const { start, end } = value as { start?: unknown; end?: unknown };
  return typeof start === "string" && typeof end === "string" ? { start, end } : null;
}

export function toCommentDTO(comment: CommentWithAuthor): CommentDTO {
  return {
    id: comment.id,
    content: comment.content,
    authorId: comment.authorId,
    author: toPerson(comment.author),
    targetType: comment.targetType,
    targetId: comment.targetId,
    anchor: toAnchor(comment.anchor),
    quote: comment.quote,
    parentId: comment.parentId,
    resolvedAt: comment.resolvedAt,
    resolvedBy: comment.resolvedBy ? toPerson(comment.resolvedBy) : null,
    editedAt: comment.editedAt,
    createdAt: comment.createdAt,
    updatedAt: comment.updatedAt,
  };
}

export function toCommentListDTO(comments: CommentWithAuthor[]): CommentDTO[] {
  return comments.map(toCommentDTO);
}

export function toCommentThreadDTO(thread: CommentThreadRecord): CommentThreadDTO {
  return { ...toCommentDTO(thread), replies: toCommentListDTO(thread.replies) };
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
  comments: CommentWithAuthor[],
  nextCursor: string | null,
  hasMore: boolean,
): PaginatedCommentsDTO {
  return {
    items: toCommentListDTO(comments),
    nextCursor,
    hasMore,
  };
}

/** GET /comments/threads: every open conversation, oldest first (capped; see hasMore). */
export interface OpenThreadsDTO {
  threads: CommentThreadDTO[];
  /** More open conversations exist than were returned. */
  hasMore: boolean;
}

/** GET /comments/threads/resolved: one page, newest conversation first. */
export interface PaginatedThreadsDTO {
  items: CommentThreadDTO[];
  nextCursor: string | null;
  hasMore: boolean;
}

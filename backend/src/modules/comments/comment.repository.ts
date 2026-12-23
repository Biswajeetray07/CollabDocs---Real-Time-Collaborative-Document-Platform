import { prisma } from "../../lib/prisma.js";
import type {Comment, CommentTargetType, Prisma } from "../../generated/prisma/client.js";
import {
  DEFAULT_COMMENTS_LIMIT,
  MAX_COMMENTS_LIMIT,
  type ValidatedCommentCursor,
} from "./comment.pagination.js";

/** Public fields of a person shown with a comment (never the password hash). */
const PERSON_SELECT = { select: { id: true, name: true, email: true } } as const;

/** Who wrote the comment, and who resolved it (conversations only). */
const PEOPLE_INCLUDE = {
  author: PERSON_SELECT,
  resolvedBy: PERSON_SELECT,
} as const;

/** Oldest first: a conversation reads top to bottom. */
const OLDEST_FIRST: Prisma.CommentOrderByWithRelationInput[] = [
  { createdAt: "asc" },
  { id: "asc" },
];

/**
 * Most replies one conversation can have. Creating more is refused, so listing them all stays
 * bounded.
 */
export const MAX_REPLIES_PER_THREAD = 200;

/** Most open conversations returned for one document (the rest: `hasMore`). */
export const MAX_OPEN_THREADS = 500;

const THREAD_INCLUDE = {
  ...PEOPLE_INCLUDE,
  replies: {
    include: PEOPLE_INCLUDE,
    orderBy: OLDEST_FIRST,
    take: MAX_REPLIES_PER_THREAD,
  },
} satisfies Prisma.CommentInclude;

/** A comment with its author (and resolver), as every write and listing returns it. */
export type CommentWithAuthor = Prisma.CommentGetPayload<{ include: typeof PEOPLE_INCLUDE }>;

/** A conversation's first comment with its replies, oldest first. */
export type CommentThreadRecord = Prisma.CommentGetPayload<{ include: typeof THREAD_INCLUDE }>;

export interface CreateCommentData {
  content: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
  /** Line or selection comments only. */
  anchor?: { start: string; end: string };
  quote?: string;
  /** Replies only. */
  parentId?: string;
}

export interface ThreadPage {
  items: CommentThreadRecord[];
  hasMore: boolean;
  nextCursor: ValidatedCommentCursor | null;
}

export interface FindCommentPageOptions {
  limit?: number;
  cursor?: ValidatedCommentCursor | null;
}

export interface CommentPage {
  items: CommentWithAuthor[];
  hasMore: boolean;
  nextCursor: ValidatedCommentCursor | null;
}

export class CommentRepository {
  async create(
    data: CreateCommentData,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<CommentWithAuthor> {
    return client.comment.create({
      data: {
        content: data.content,
        authorId: data.authorId,
        targetType: data.targetType,
        targetId: data.targetId,
        ...(data.anchor ? { anchor: data.anchor, quote: data.quote ?? null } : {}),
        ...(data.parentId ? { parentId: data.parentId } : {}),
      },
      include: PEOPLE_INCLUDE,
    });
  }

  /**
   * Every open conversation of a target (first comments that are not resolved), oldest first,
   * each with its replies. Bounded: at most MAX_OPEN_THREADS (`hasMore` when there are more).
   */
  async findOpenThreads(
    targetType: CommentTargetType,
    targetId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<{ items: CommentThreadRecord[]; hasMore: boolean }> {
    const records = await client.comment.findMany({
      where: { targetType, targetId, parentId: null, resolvedAt: null },
      orderBy: OLDEST_FIRST,
      take: MAX_OPEN_THREADS + 1,
      include: THREAD_INCLUDE,
    });
    const hasMore = records.length > MAX_OPEN_THREADS;
    return { items: hasMore ? records.slice(0, MAX_OPEN_THREADS) : records, hasMore };
  }

  /**
   * One page of a target's resolved conversations with their replies, newest conversation
   * first. Same keyset rules as findPageByTarget, applied to first comments only.
   */
  async findResolvedThreadsPage(
    targetType: CommentTargetType,
    targetId: string,
    options: FindCommentPageOptions = {},
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<ThreadPage> {
    const limit = clampLimit(options.limit);
    const cursor = options.cursor ?? null;

    const records = await client.comment.findMany({
      where: {
        targetType,
        targetId,
        parentId: null,
        resolvedAt: { not: null },
        ...(cursor ? keysetBefore(cursor) : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: THREAD_INCLUDE,
    });

    return toPage(records, limit);
  }

  /** How many replies a conversation has (to enforce MAX_REPLIES_PER_THREAD). */
  async countReplies(
    parentId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<number> {
    return client.comment.count({ where: { parentId } });
  }

  /** Resolves (resolverId) or reopens (null) a conversation. Leaves editedAt alone. */
  async setResolved(
    id: string,
    resolverId: string | null,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<CommentWithAuthor> {
    return client.comment.update({
      where: { id },
      data: resolverId
        ? { resolvedAt: new Date(), resolvedById: resolverId }
        : { resolvedAt: null, resolvedById: null },
      include: PEOPLE_INCLUDE,
    });
  }

  /** One comment with its author and resolver (for answers that change nothing). */
  async findByIdWithPeople(
    id: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<CommentWithAuthor | null> {
    return client.comment.findUnique({ where: { id }, include: PEOPLE_INCLUDE });
  }

  /**
   * API-03C: one keyset-paginated page of a target's comments, newest first.
   *
   * 1. Target isolation: every query filters by targetType AND targetId; the cursor predicate
   *    is only added alongside them, never instead of them.
   * 2. Keyset order `(createdAt DESC, id DESC)`; the id tie-breaker makes the order total, so
   *    comments sharing a timestamp are neither repeated nor skipped across pages.
   * 3. Keyset predicate `createdAt < c.createdAt OR (createdAt = c.createdAt AND id < c.id)`.
   * 4. Fetches limit + 1 rows to detect hasMore without a COUNT; the extra row is never
   *    returned, and nextCursor is the position of the LAST RETURNED item.
   * 5. Never unbounded: limit defaults to 20 and is clamped to 1–50 for direct callers.
   */
  async findPageByTarget(
    targetType: CommentTargetType,
    targetId: string,
    options: FindCommentPageOptions = {},
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<CommentPage> {
    const limit = clampLimit(options.limit);
    const cursor = options.cursor ?? null;

    const records = await client.comment.findMany({
      where: {
        targetType,
        targetId,
        ...(cursor ? keysetBefore(cursor) : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
      include: PEOPLE_INCLUDE,
    });

    return toPage(records, limit);
  }

  async findById(
    id: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Comment | null> {
    return client.comment.findUnique({
      where: { id },
    });
  }

  async update(
    id: string,
    content: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<CommentWithAuthor> {
    return client.comment.update({
      where: { id },
      data: { content, editedAt: new Date() },
      include: PEOPLE_INCLUDE,
    });
  }

  async delete(
    id: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Comment> {
    return client.comment.delete({
      where: { id },
    });
  }

  async deleteByTarget(
    targetType: CommentTargetType,
    targetId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<number> {
    const result = await client.comment.deleteMany({
      where: {
        targetType,
        targetId,
      },
    });
    return result.count;
  }

  /**
   * Bulk variant of deleteByTarget for many targets of one type (e.g. every document in a
   * folder subtree). Comments have no FK to their target, so callers that delete targets
   * must remove their comments explicitly, in the same transaction.
   */
  async deleteByTargets(
    targetType: CommentTargetType,
    targetIds: string[],
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<number> {
    if (targetIds.length === 0) {
      return 0;
    }

    const result = await client.comment.deleteMany({
      where: {
        targetType,
        targetId: { in: targetIds },
      },
    });
    return result.count;
  }

  /**
   * Deletes every comment targeting a document of the given workspace, in one statement.
   * Used by workspace deletion (DATA-03): the workspace cascade removes its documents, but
   * comments have no FK to documents, so they must be removed explicitly in the same
   * transaction. The document set is resolved by a subquery inside PostgreSQL, so no IDs are
   * loaded into memory and there is no unbounded parameter list. Returns the deleted count.
   */
  async deleteByWorkspaceDocuments(
    workspaceId: string,
    client: Prisma.TransactionClient,
  ): Promise<number> {
    return client.$executeRaw`
      DELETE FROM "comments"
      WHERE "targetType" = 'DOCUMENT'
        AND "targetId" IN (
          SELECT id
          FROM "documents"
          WHERE "workspaceId" = ${workspaceId}
        )
    `;
  }
}

/** Never unbounded: the default page size, clamped to 1–MAX_COMMENTS_LIMIT for direct callers. */
function clampLimit(requested: number | undefined): number {
  const raw =
    typeof requested === "number" && Number.isFinite(requested)
      ? Math.trunc(requested)
      : DEFAULT_COMMENTS_LIMIT;
  return Math.min(Math.max(raw, 1), MAX_COMMENTS_LIMIT);
}

/** Keyset predicate for "after this position" in (createdAt DESC, id DESC) order. */
function keysetBefore(cursor: ValidatedCommentCursor) {
  return {
    OR: [
      { createdAt: { lt: cursor.createdAt } },
      { createdAt: cursor.createdAt, id: { lt: cursor.id } },
    ],
  };
}

/** limit + 1 rows in: the page, whether more exist, and the cursor of the last RETURNED row. */
function toPage<T extends { createdAt: Date; id: string }>(records: T[], limit: number) {
  const hasMore = records.length > limit;
  const items = hasMore ? records.slice(0, limit) : records;
  const lastItem = items.length > 0 ? items[items.length - 1] : null;
  return {
    items,
    hasMore,
    nextCursor: hasMore && lastItem ? { createdAt: lastItem.createdAt, id: lastItem.id } : null,
  };
}

export const commentRepository = new CommentRepository();

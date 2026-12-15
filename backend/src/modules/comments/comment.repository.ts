import { prisma } from "../../lib/prisma.js";
import type {Comment, CommentTargetType, Prisma } from "../../generated/prisma/client.js";
import {
  DEFAULT_COMMENTS_LIMIT,
  MAX_COMMENTS_LIMIT,
  type ValidatedCommentCursor,
} from "./comment.pagination.js";

export interface CreateCommentData {
  content: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
}

export interface FindCommentPageOptions {
  limit?: number;
  cursor?: ValidatedCommentCursor | null;
}

export interface CommentPage {
  items: Comment[];
  hasMore: boolean;
  nextCursor: ValidatedCommentCursor | null;
}

export class CommentRepository {
  async create(
    data: CreateCommentData,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Comment> {
    return client.comment.create({
      data: {
        content: data.content,
        authorId: data.authorId,
        targetType: data.targetType,
        targetId: data.targetId,
      },
    });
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
    const rawLimit =
      typeof options.limit === "number" && Number.isFinite(options.limit)
        ? Math.trunc(options.limit)
        : DEFAULT_COMMENTS_LIMIT;
    const limit = Math.min(Math.max(rawLimit, 1), MAX_COMMENTS_LIMIT);
    const cursor = options.cursor ?? null;

    const records = await client.comment.findMany({
      where: {
        targetType,
        targetId,
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1,
    });

    const hasMore = records.length > limit;
    const items = hasMore ? records.slice(0, limit) : records;
    const lastItem = items.length > 0 ? items[items.length - 1] : null;

    return {
      items,
      hasMore,
      nextCursor:
        hasMore && lastItem
          ? { createdAt: lastItem.createdAt, id: lastItem.id }
          : null,
    };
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
  ): Promise<Comment> {
    return client.comment.update({
      where: { id },
      data: { content },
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

export const commentRepository = new CommentRepository();

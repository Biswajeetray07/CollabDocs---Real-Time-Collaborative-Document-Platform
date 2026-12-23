import { prisma } from "../../lib/prisma.js";
import type { Prisma } from "../../generated/prisma/client.js";
import type {
  CreateNotificationInput,
  ListNotificationsRepositoryOptions,
} from "./notification.types.js";
import type { ValidatedNotificationCursor } from "./notification.pagination.js";

/**
 * Type representing a Notification database record with populated actor attribution.
 * Email is strictly excluded to prevent sensitive data leakage.
 */
export type NotificationRecordWithActor = Prisma.NotificationGetPayload<{
  include: {
    actor: {
      select: {
        id: true;
        name: true;
      };
    };
  };
}>;

export interface ListNotificationsRepositoryResult {
  items: NotificationRecordWithActor[];
  hasMore: boolean;
  nextCursor: ValidatedNotificationCursor | null;
}

export type MarkAsReadRepositoryResult = Prisma.BatchPayload;
export type MarkAllReadRepositoryResult = Prisma.BatchPayload;

const NOTIFICATION_ACTOR_SELECT = {
  id: true,
  name: true,
} as const;

export class NotificationRepository {
  /**
   * Persists a single notification record using a mandatory transaction client.
   *
   * Transaction Architecture:
   * Uses exclusively the supplied `tx: Prisma.TransactionClient` from the coordinating service.
   * Does NOT fall back to the root Prisma client.
   * Propagates all database errors to allow the caller's transaction to roll back.
   *
   * Returns the record with the same safe actor projection as the inbox reads, so the caller
   * can map it with toNotificationDTO for post-commit real-time delivery (RT-02).
   *
   * @param tx - Mandatory active Prisma TransactionClient from the coordinating service.
   * @param input - Strongly-typed discriminated notification creation input.
   * @returns The created Notification record with joined actor `{ id, name }`.
   * @throws Error - Propagates any database/foreign-key errors to abort the transaction.
   */
  async createNotification(
    tx: Prisma.TransactionClient,
    input: CreateNotificationInput,
  ): Promise<NotificationRecordWithActor> {
    return tx.notification.create({
      data: {
        eventType: input.eventType,
        recipientId: input.recipientId,
        actorId: input.actorId,
        workspaceId: input.workspaceId,
        documentId: input.documentId ?? null,
        data: input.data,
      },
      include: {
        actor: {
          select: NOTIFICATION_ACTOR_SELECT,
        },
      },
    });
  }

  /**
   * Persists several notifications in a single INSERT on the caller's transaction, returning
   * them with the same safe actor projection as createNotification (for post-commit delivery).
   * Validation and self-notification filtering are the service's job.
   */
  async createNotifications(
    tx: Prisma.TransactionClient,
    inputs: readonly CreateNotificationInput[],
  ): Promise<NotificationRecordWithActor[]> {
    return tx.notification.createManyAndReturn({
      data: inputs.map((input) => ({
        eventType: input.eventType,
        recipientId: input.recipientId,
        actorId: input.actorId,
        workspaceId: input.workspaceId,
        documentId: input.documentId ?? null,
        data: input.data,
      })),
      include: {
        actor: {
          select: NOTIFICATION_ACTOR_SELECT,
        },
      },
    });
  }

  /**
   * Retrieves a paginated list of notifications for a specific recipient using keyset pagination.
   *
   * Performance & Design Invariants:
   * 1. Recipient Isolation: Strictly filters by `recipientId`.
   * 2. Keyset Ordering: Strictly ordered by `(createdAt DESC, id DESC)`, matching the approved composite index.
   * 3. Keyset Predicate: `(createdAt < cursor.createdAt) OR (createdAt = cursor.createdAt AND id < cursor.id)`.
   * 4. Zero Count Query: Fetches `limit + 1` rows to evaluate `hasMore` without a costly COUNT(*) scan.
   * 5. Filter Support: Applies `readAt: null` when `unreadOnly` is true.
   * 6. Actor Attribution: Safely projects actor `{ id, name }`, strictly omitting email.
   *
   * @param recipientId - Authenticated recipient's user ID.
   * @param options - Validated pagination and filter options (limit, cursor, unreadOnly).
   * @param client - Database client (defaults to standard prisma client; accepts tx if caller is inside a transaction).
   */
  async listByRecipient(
    recipientId: string,
    options: ListNotificationsRepositoryOptions,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<ListNotificationsRepositoryResult> {
    const { limit, cursor, unreadOnly } = options;

    const where: Prisma.NotificationWhereInput = {
      recipientId,
      ...(unreadOnly ? { readAt: null } : {}),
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
    };

    const records = await client.notification.findMany({
      where,
      orderBy: [
        { createdAt: "desc" },
        { id: "desc" },
      ],
      take: limit + 1,
      include: {
        actor: {
          select: NOTIFICATION_ACTOR_SELECT,
        },
      },
    });

    const hasMore = records.length > limit;
    const items = hasMore ? records.slice(0, limit) : records;
    const lastItem = items.length > 0 ? items[items.length - 1] : null;

    const nextCursor: ValidatedNotificationCursor | null =
      hasMore && lastItem
        ? {
            createdAt: lastItem.createdAt,
            id: lastItem.id,
          }
        : null;

    return {
      items,
      hasMore,
      nextCursor,
    };
  }

  /**
   * Counts unread notifications for a specific recipient.
   *
   * Database Index:
   * Leverages the composite index `@@index([recipientId, readAt])`
   * for an efficient index-only scan in PostgreSQL.
   *
   * @param recipientId - Authenticated recipient's user ID.
   * @param client - Database client (defaults to standard prisma client; accepts tx if caller is inside a transaction).
   * @returns Total count of unread notifications as a number.
   * @throws Error - Propagates any database errors to the caller.
   */
  async countUnreadByRecipient(
    recipientId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<number> {
    return client.notification.count({
      where: {
        recipientId,
        readAt: null,
      },
    });
  }

  /**
   * Retrieves a single notification record by ID scoped to a specific recipient.
   * Includes the actor relation with safe projection (id, name; strictly omitting email).
   *
   * Security & Isolation Invariants:
   * 1. Recipient Scoping: Strictly filters by both `id` and `recipientId`.
   *    Never returns a notification belonging to another recipient.
   * 2. Actor Attribution: Safely projects actor `{ id, name }`, strictly omitting sensitive fields.
   *
   * @param recipientId - Authenticated recipient's user ID.
   * @param notificationId - Notification UUID to look up.
   * @param client - Database client (defaults to standard prisma client; accepts tx if caller is inside a transaction).
   * @returns The notification record with joined actor, or null if not found.
   * @throws Error - Propagates any database errors to the caller.
   */
  async findByIdAndRecipient(
    recipientId: string,
    notificationId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<NotificationRecordWithActor | null> {
    return client.notification.findFirst({
      where: {
        id: notificationId,
        recipientId,
      },
      include: {
        actor: {
          select: NOTIFICATION_ACTOR_SELECT,
        },
      },
    });
  }

  /**
   * Conditionally marks a single notification as read using a single atomic updateMany operation.
   *
   * Concurrency & Security Invariants:
   * 1. Atomic Guard: Includes `readAt: null` in the WHERE predicate to ensure that only
   *    currently unread notifications transition to read.
   * 2. Recipient Isolation: Strictly scopes by `recipientId` to prevent cross-recipient updates.
   * 3. Zero-Update Distinction: Returns `{ count }` without performing a follow-up lookup.
   *    The service layer evaluates `count === 0` to differentiate between not-found, already-read,
   *    and concurrent conflict states.
   *
   * @param recipientId - Authenticated recipient's user ID.
   * @param notificationId - Notification UUID to mark as read.
   * @param readAt - Timestamp to record (defaults to a newly generated Date).
   * @param client - Database client (defaults to standard prisma client; accepts tx if caller is inside a transaction).
   * @returns Prisma.BatchPayload containing `{ count: number }` indicating whether 1 or 0 rows were updated.
   * @throws Error - Propagates any database errors to the caller.
   */
  async markAsRead(
    recipientId: string,
    notificationId: string,
    readAt: Date = new Date(),
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Prisma.BatchPayload> {
    return client.notification.updateMany({
      where: {
        id: notificationId,
        recipientId,
        readAt: null,
      },
      data: {
        readAt,
      },
    });
  }

  /**
   * Marks all unread notifications as read for a specific recipient using a single atomic updateMany operation.
   *
   * Concurrency & Security Invariants:
   * 1. Atomic Batch Update: Executes a single SQL UPDATE statement without loading rows into memory.
   * 2. Recipient Isolation: Strictly scoped by `recipientId` so users can only update their own inbox.
   * 3. Unread-Only Condition: Matches `readAt: null` so already-read rows remain unmodified and retain their point-in-time timestamp.
   * 4. Zero-Update Support: Returns `{ count }` without throwing; if no unread notifications exist, returns `{ count: 0 }`.
   *
   * @param recipientId - Authenticated recipient's user ID.
   * @param readAt - Timestamp to record (defaults to a newly generated Date).
   * @param client - Database client (defaults to standard prisma client; accepts tx if caller is inside a transaction).
   * @returns Prisma.BatchPayload containing `{ count: number }` indicating how many rows were updated.
   * @throws Error - Propagates any database errors to the caller.
   */
  async markAllAsRead(
    recipientId: string,
    readAt: Date = new Date(),
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<Prisma.BatchPayload> {
    return client.notification.updateMany({
      where: {
        recipientId,
        readAt: null,
      },
      data: {
        readAt,
      },
    });
  }
}

export const notificationRepository = new NotificationRepository();

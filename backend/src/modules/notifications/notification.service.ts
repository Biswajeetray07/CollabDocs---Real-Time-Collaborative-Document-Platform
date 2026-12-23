import { z } from "zod";
import type { Prisma } from "../../generated/prisma/client.js";
import { prisma } from "../../lib/prisma.js";
import { BadRequestError, NotFoundError, ConflictError } from "../../errors/app.error.js";
import { notificationRepository, NotificationRepository, type NotificationRecordWithActor, } from "./notification.repository.js";
import type { CreateNotificationInput, ListNotificationsOptions, ListNotificationsResult, MarkAllAsReadResult, NotificationDTO, UnreadCountResult} from "./notification.types.js";
import type { ValidatedNotificationCursor } from "./notification.pagination.js";
import { createNotificationInputSchema, decodeNotificationCursor, encodeNotificationCursor} from "./notification.validator.js";
import { toNotificationDTO, toNotificationListDTO, InternalNotificationValidationError } from "./notification.dto.js";
import { logger } from "../../lib/logger.js";

// ─── Internal invariant validation (NOTIF-02) ─────────────────────────────────
// These checks guard data produced inside the application (creation input built from database
// rows, the authenticated user's ID). A failure is a server fault: it is logged with issue
// paths/codes only (never values) and surfaces as a 500, not as a client 400 "Validation failed".

const recipientIdSchema = z.string().uuid("Recipient ID must be a valid UUID");

function logInternalValidationFailure(
  check: "createNotificationInput" | "recipientId",
  error: z.ZodError,
  eventType?: unknown,
): void {
  logger.error(
    {
      check,
      ...(eventType !== undefined ? { eventType } : {}),
      issues: error.issues.map((issue) => ({ path: issue.path, code: issue.code })),
    },
    "Internal notification validation failed",
  );
}

/** Validates the authenticated recipient ID; an invalid ID is an internal error. */
function validateRecipientId(recipientId: string): string {
  const result = recipientIdSchema.safeParse(recipientId);
  if (!result.success) {
    logInternalValidationFailure("recipientId", result.error);
    throw new InternalNotificationValidationError();
  }
  return result.data;
}

export class NotificationService {
  constructor(
    private readonly repo: NotificationRepository = notificationRepository,
  ) {}

  /**
   * Persists a single notification record within an active caller transaction.
   *
   * Architectural & Business Invariants:
   * 1. Mandatory Unit-of-Work: Requires an active `tx: Prisma.TransactionClient`.
   *    Never creates an internal transaction or falls back to root prisma.
   * 2. Schema Validation: Validates input shape, event type discriminator, UUID formats,
   *    and strict JSON payload schemas before persistence.
   * 3. Self-Notification Suppression: If `actorId === recipientId`, returns `null`
   *    immediately without persisting to the database.
   * 4. Persistence Delegation: Delegates to `NotificationRepository.createNotification`.
   * 5. Error Propagation: Propagates any database errors to allow caller transaction rollback.
   * 6. Internal Invariant (NOTIF-02): the input is built by services from database rows, so a
   *    schema failure throws InternalNotificationValidationError (500, logged without values),
   *    which still aborts and rolls back the caller's transaction.
   *
   * @param tx - Active Prisma transaction client from the coordinating service.
   * @param input - Strongly typed discriminated notification creation input.
   * @returns The created Notification record (with joined actor, ready for toNotificationDTO),
   *   or `null` if suppressed as a self-notification.
   */
  async createNotification(
    tx: Prisma.TransactionClient,
    input: CreateNotificationInput,
  ): Promise<NotificationRecordWithActor | null> {
    // 1. Validate creation input against the discriminated schema before persistence
    const parsed = createNotificationInputSchema.safeParse(input);
    if (!parsed.success) {
      logInternalValidationFailure(
        "createNotificationInput",
        parsed.error,
        (input as { eventType?: unknown } | null | undefined)?.eventType,
      );
      throw new InternalNotificationValidationError();
    }
    const validatedInput = parsed.data;

    // 2. Enforce self-notification rule: users are never notified of their own actions
    if (validatedInput.actorId === validatedInput.recipientId) {
      return null;
    }

    // 3. Delegate to repository within the caller's transaction
    return this.repo.createNotification(tx, validatedInput);
  }

  /**
   * Persists several notifications in ONE insert within the caller's transaction (one event
   * telling several people, e.g. a reply notifying everyone in the conversation). Same rules as
   * createNotification for each input: schema validation (NOTIF-02: a failure is an internal
   * 500 that rolls the caller back) and self-notification suppression. Returns the created
   * records (with joined actor) in input order; an empty list when nothing is left to create.
   */
  async createNotifications(
    tx: Prisma.TransactionClient,
    inputs: readonly CreateNotificationInput[],
  ): Promise<NotificationRecordWithActor[]> {
    const toCreate: CreateNotificationInput[] = [];
    for (const input of inputs) {
      const parsed = createNotificationInputSchema.safeParse(input);
      if (!parsed.success) {
        logInternalValidationFailure(
          "createNotificationInput",
          parsed.error,
          (input as { eventType?: unknown } | null | undefined)?.eventType,
        );
        throw new InternalNotificationValidationError();
      }
      if (parsed.data.actorId !== parsed.data.recipientId) {
        toCreate.push(parsed.data);
      }
    }

    if (toCreate.length === 0) {
      return [];
    }
    return this.repo.createNotifications(tx, toCreate);
  }

  /**
   * Retrieves a paginated list of notifications for the specified recipient.
   *
   * Architectural & Business Invariants:
   * 1. Recipient Isolation: Strictly scopes queries by the supplied recipient ID; never unrestricted.
   * 2. Keyset Pagination: Reuses repository keyset pagination ordering (createdAt DESC, id DESC).
   * 3. Cursor Translation: Decodes opaque base64url cursor strings into ValidatedNotificationCursor
   *    and encodes output nextCursor as base64url.
   * 4. Boundary Validation: Validates persisted JSON payloads via event schemas before mapping.
   * 5. DTO Projection: Maps database records into strongly-typed discriminated NotificationDTOs.
   * 6. No Raw Queries: Delegates persistence and querying exclusively to NotificationRepository.
   *
   * @param recipientId - UUID of the authenticated recipient.
   * @param options - Validated listing options (limit, cursor, unreadOnly).
   * @param client - Database client (defaults to standard prisma client; accepts tx if caller is inside a transaction).
   * @returns Paginated result containing items (NotificationDTO[]), nextCursor, and hasMore.
   */
  async listNotifications(
    recipientId: string,
    options?: ListNotificationsOptions,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<ListNotificationsResult> {
    // 1. Recipient validation
    const validatedRecipientId = validateRecipientId(recipientId);

    // 2. Options validation & defaults (ensuring internal callers cannot bypass validation)
    const limit = options?.limit !== undefined ? options.limit : 20;
    if (
      typeof limit !== "number" ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 50
    ) {
      throw new BadRequestError("Limit must be an integer between 1 and 50");
    }

    let cursor: ValidatedNotificationCursor | undefined = undefined;
    if (options?.cursor !== undefined) {
      if (typeof options.cursor !== "string") {
        throw new BadRequestError("Invalid pagination cursor");
      }
      cursor = decodeNotificationCursor(options.cursor);
    }

    let unreadOnly = false;
    if (options?.unreadOnly !== undefined) {
      if (typeof options.unreadOnly !== "boolean") {
        throw new BadRequestError(
          "Invalid unreadOnly filter: must be a boolean",
        );
      }
      unreadOnly = options.unreadOnly;
    }

    // 3. Delegate to repository with recipient scoping
    const repoResult = await this.repo.listByRecipient(
      validatedRecipientId,
      {
        limit,
        cursor,
        unreadOnly,
      },
      client,
    );

    // 4. Map records to approved discriminated NotificationDTOs (validating payloads)
    const items = toNotificationListDTO(repoResult.items);

    // 5. Encode nextCursor if hasMore
    const nextCursor = repoResult.nextCursor
      ? encodeNotificationCursor(repoResult.nextCursor)
      : null;

    return {
      items,
      nextCursor,
      hasMore: repoResult.hasMore,
    };
  }

  /**
   * Retrieves the count of unread notifications for a specific recipient.
   *
   * Architectural & Business Invariants:
   * 1. Recipient Isolation: Validates recipient ID using project-standard UUID schema.
   * 2. Delegation: Delegates count query exclusively to NotificationRepository.countUnreadByRecipient.
   * 3. Read Operation: Uses caller-provided client or standard prisma client; does not create a transaction.
   * 4. Return Contract: Returns `{ unreadCount: number }`.
   * 5. Error Propagation: Database errors propagate directly to caller.
   *
   * @param recipientId - UUID of the authenticated recipient.
   * @param client - Database client (defaults to standard prisma client; accepts tx if caller is inside a transaction).
   * @returns Object containing `{ unreadCount: number }`.
   */
  async getUnreadCount(
    recipientId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<UnreadCountResult> {
    const validatedRecipientId = validateRecipientId(recipientId);

    const unreadCount = await this.repo.countUnreadByRecipient(
      validatedRecipientId,
      client,
    );

    return { unreadCount };
  }

  /**
   * Marks a single notification as read for a specific recipient using atomic conditional update.
   *
   * Architectural & Business Invariants:
   * 1. Recipient Isolation & Scoping: Validates both recipientId and notificationId as UUIDs.
   *    All repository queries are scoped to recipientId to prevent cross-tenant data access or leaking existence.
   * 2. Non-existent or Cross-Tenant Notification: Throws NotFoundError("Notification not found")
   *    if the notification does not exist or belongs to another recipient.
   * 3. Atomic Conditional Update: Executes an atomic update where `{ id, recipientId, readAt: null }`.
   *    - If exactly 1 row updated: Retrieves notification and returns mapped NotificationDTO.
   *    - If 0 rows updated:
   *        a. Performs recipient-scoped lookup. If missing, throws NotFoundError("Notification not found").
   *        b. If already read (readAt !== null), returns mapped NotificationDTO preserving original readAt (idempotent).
   *        c. If still unread, retries atomic conditional update once.
   *        d. If retry succeeds (1 row updated), retrieves and returns mapped NotificationDTO.
   *        e. If retry fails (0 rows updated) and recheck shows now read, returns mapped NotificationDTO.
   *        f. If it remains unread or unresolved, throws ConflictError("Concurrent notification state change, please retry").
   * 4. Invariant: Never returns a DTO with readAt: null on any successful path.
   * 5. DTO Mapping: Uses toNotificationDTO mapper without exposing recipientId.
   * 6. Error Propagation: Database errors propagate directly to caller.
   *
   * @param recipientId - UUID of the authenticated recipient.
   * @param notificationId - UUID of the notification to mark as read.
   * @param client - Database client (defaults to standard prisma client; accepts tx if caller is inside a transaction).
   * @returns Strongly typed discriminated NotificationDTO.
   */
  async markAsRead(
    recipientId: string,
    notificationId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<NotificationDTO> {
    const validatedRecipientId = validateRecipientId(recipientId);

    const validatedNotificationId = z
      .string()
      .uuid("Notification ID must be a valid UUID")
      .parse(notificationId);

    // 1. Attempt atomic conditional update (readAt: null)
    const updateResult = await this.repo.markAsRead(
      validatedRecipientId,
      validatedNotificationId,
      undefined,
      client,
    );

    // If exactly one row was updated, fetch and return the mapped DTO
    if (updateResult.count === 1) {
      const record = await this.repo.findByIdAndRecipient(
        validatedRecipientId,
        validatedNotificationId,
        client,
      );

      if (!record) {
        throw new NotFoundError("Notification not found");
      }

      if (record.readAt === null) {
        throw new ConflictError(
          "Concurrent notification state change, please retry",
        );
      }

      return toNotificationDTO(record);
    }

    // If zero rows were updated:
    // 2. Perform a recipient-scoped lookup
    const initialCheck = await this.repo.findByIdAndRecipient(
      validatedRecipientId,
      validatedNotificationId,
      client,
    );

    // If no notification exists for this recipient, throw 404
    if (!initialCheck) {
      throw new NotFoundError("Notification not found");
    }

    // If it is already read, return its DTO without modifying the original readAt
    if (initialCheck.readAt !== null) {
      return toNotificationDTO(initialCheck);
    }

    // If it still appears unread, retry the atomic conditional update once
    const retryResult = await this.repo.markAsRead(
      validatedRecipientId,
      validatedNotificationId,
      undefined,
      client,
    );

    if (retryResult.count === 1) {
      const retryRecord = await this.repo.findByIdAndRecipient(
        validatedRecipientId,
        validatedNotificationId,
        client,
      );

      if (!retryRecord) {
        throw new NotFoundError("Notification not found");
      }

      if (retryRecord.readAt === null) {
        throw new ConflictError(
          "Concurrent notification state change, please retry",
        );
      }

      return toNotificationDTO(retryRecord);
    }

    // If retry failed, perform a final recipient-scoped recheck
    const finalRecheck = await this.repo.findByIdAndRecipient(
      validatedRecipientId,
      validatedNotificationId,
      client,
    );

    if (finalRecheck && finalRecheck.readAt !== null) {
      return toNotificationDTO(finalRecheck);
    }

    // If it remains unread or the state cannot be resolved after retry
    throw new ConflictError(
      "Concurrent notification state change, please retry",
    );
  }

  /**
   * Marks all unread notifications as read for a specific recipient.
   *
   * Architectural & Business Invariants:
   * 1. Recipient Isolation: Validates recipient ID using project-standard UUID schema before repository access.
   * 2. Atomic Bulk Update: Delegates to NotificationRepository.markAllAsRead which executes
   *    a single atomic updateMany scoped to `{ recipientId, readAt: null }`.
   * 3. Idempotency & Preservation: Already-read notifications retain their original readAt timestamps.
   * 4. Zero-Update Guarantee: If no unread notifications exist, returns `{ updatedCount: 0 }`.
   * 5. Read/Write Delegation: Forwards caller-provided client or defaults to standard prisma client; does not create a transaction.
   * 6. Return Contract: Returns `{ updatedCount: number }` matching repository BatchPayload.count.
   * 7. Error Propagation: Propagates database errors directly to caller.
   *
   * @param recipientId - UUID of the authenticated recipient.
   * @param client - Database client (defaults to standard prisma client; accepts tx if caller is inside a transaction).
   * @returns Object containing `{ updatedCount: number }`.
   */
  async markAllAsRead(
    recipientId: string,
    client: Prisma.TransactionClient | typeof prisma = prisma,
  ): Promise<MarkAllAsReadResult> {
    const validatedRecipientId = validateRecipientId(recipientId);

    const result = await this.repo.markAllAsRead(
      validatedRecipientId,
      undefined,
      client,
    );

    return { updatedCount: result.count };
  }
}

export const notificationService = new NotificationService();

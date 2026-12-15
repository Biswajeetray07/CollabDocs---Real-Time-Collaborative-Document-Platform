import { getIO, getUserRoom } from "../../lib/socket.js";
import { logger } from "../../lib/logger.js";
import { toNotificationDTO } from "./notification.dto.js";
import type { NotificationRecordWithActor } from "./notification.repository.js";

// ─── Event Names ─────────────────────────────────────────────────────────────

export const NOTIFICATION_CREATED_EVENT = "notification:created";

// ─── Emitter Interface ───────────────────────────────────────────────────────

export interface NotificationSocketEmitterInterface {
  emitNotificationsCreated(
    records: ReadonlyArray<NotificationRecordWithActor | null>,
  ): void;
}

// ─── Emitter Implementation ──────────────────────────────────────────────────

/**
 * Dedicated emitter for real-time delivery of persisted in-app notifications (RT-02).
 * Scoped strictly to Socket.IO delivery without business logic or database access.
 *
 * Callers invoke it only after the transaction that persisted the notifications has
 * committed. Delivery is best-effort and at-most-once: the persisted notification is the
 * source of truth, and clients re-fetch the inbox over REST on reconnect.
 */
export class NotificationSocketEmitter implements NotificationSocketEmitterInterface {
  /**
   * Emits `notification:created` with the public NotificationDTO to each recipient's personal
   * room. Null entries (self-notifications that were never persisted) are skipped. Each record
   * is attempted independently: a failure is logged and the remaining records are still sent.
   * Never throws to the caller.
   */
  emitNotificationsCreated(
    records: ReadonlyArray<NotificationRecordWithActor | null>,
  ): void {
    for (const record of records) {
      if (!record) {
        continue;
      }

      try {
        const io = getIO();
        io.to(getUserRoom(record.recipientId)).emit(
          NOTIFICATION_CREATED_EVENT,
          toNotificationDTO(record),
        );
      } catch (err) {
        logger.error(
          {
            err,
            notificationId: record.id,
            recipientId: record.recipientId,
            eventType: record.eventType,
          },
          "Failed to emit notification:created event",
        );
      }
    }
  }
}

export const notificationSocketEmitter: NotificationSocketEmitterInterface =
  new NotificationSocketEmitter();

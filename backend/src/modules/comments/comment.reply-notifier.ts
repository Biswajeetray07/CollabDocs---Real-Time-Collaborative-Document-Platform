import type { Prisma } from "../../generated/prisma/client.js";
import { NotificationEventType } from "../../generated/prisma/client.js";
import {
  notificationService,
  type NotificationService,
} from "../notifications/notification.service.js";
import {
  notificationSocketEmitter,
  type NotificationSocketEmitterInterface,
} from "../notifications/notification.socket-emitter.js";
import type { NotificationRecordWithActor } from "../notifications/notification.repository.js";
import { REPLY_EXCERPT_MAX_LENGTH } from "../notifications/notification.payload.schema.js";

/** Most people one reply notifies (a conversation can have up to 200 replies). */
export const MAX_REPLY_NOTIFICATION_RECIPIENTS = 50;

export interface ReplyNotificationInput {
  /** The conversation's first comment. */
  threadId: string;
  /** The reply just written. */
  commentId: string;
  /** Who wrote the reply (never notified). */
  authorId: string;
  documentId: string;
  workspaceId: string;
  content: string;
}

/** The start of the reply, as shown in the notification. */
export function replyExcerpt(content: string): string {
  const text = content.trim().replace(/\s+/g, " ");
  return text.length > REPLY_EXCERPT_MAX_LENGTH
    ? `${text.slice(0, REPLY_EXCERPT_MAX_LENGTH)}…`
    : text;
}

/**
 * COMMENT_REPLIED notifications: a reply tells everyone already in the conversation — whoever
 * started it and everyone who replied before — except the person replying.
 *
 * Only people who can still read the document are told: every workspace member can read every
 * document of the workspace (document-level roles change editing and commenting, never
 * reading), so "still a member of the workspace" is the test. Someone who left keeps their old
 * comments but hears nothing more. At most MAX_REPLY_NOTIFICATION_RECIPIENTS people, the
 * earliest participants first.
 */
export class CommentReplyNotifier {
  constructor(
    private readonly notifications: Pick<NotificationService, "createNotifications"> = notificationService,
    private readonly emitter: NotificationSocketEmitterInterface = notificationSocketEmitter,
  ) {}

  /**
   * Creates the notifications inside the reply's transaction (they commit or roll back with
   * it). Returns the created records, for `emit` after the commit.
   */
  async createInTransaction(
    tx: Prisma.TransactionClient,
    reply: ReplyNotificationInput,
  ): Promise<NotificationRecordWithActor[]> {
    // A conversation has at most 1 + MAX_REPLIES_PER_THREAD comments, so this read is bounded;
    // de-duplicated here (Prisma's `distinct` runs in memory anyway, and `take` would then
    // count comments, not people)
    const comments = await tx.comment.findMany({
      where: {
        OR: [{ id: reply.threadId }, { parentId: reply.threadId }],
        authorId: { not: reply.authorId },
        author: { workspaceMemberships: { some: { workspaceId: reply.workspaceId } } },
      },
      orderBy: { createdAt: "asc" },
      select: { authorId: true },
    });
    const recipientIds = [...new Set(comments.map((comment) => comment.authorId))].slice(
      0,
      MAX_REPLY_NOTIFICATION_RECIPIENTS,
    );
    if (recipientIds.length === 0) {
      return [];
    }

    // Name snapshots, so the notification still reads correctly after a rename or deletion
    const document = await tx.document.findUnique({
      where: { id: reply.documentId },
      select: { name: true, workspace: { select: { name: true } } },
    });
    if (!document) {
      return [];
    }

    const excerpt = replyExcerpt(reply.content);
    return this.notifications.createNotifications(
      tx,
      recipientIds.map((recipientId) => ({
        eventType: NotificationEventType.COMMENT_REPLIED,
        recipientId,
        actorId: reply.authorId,
        workspaceId: reply.workspaceId,
        documentId: reply.documentId,
        data: {
          documentTitle: document.name,
          workspaceName: document.workspace.name,
          threadId: reply.threadId,
          commentId: reply.commentId,
          excerpt,
        },
      })),
    );
  }

  /** Pushes the created notifications to their recipients. Call after the commit; never throws. */
  emit(records: readonly NotificationRecordWithActor[]): void {
    if (records.length > 0) {
      this.emitter.emitNotificationsCreated(records);
    }
  }
}

export const commentReplyNotifier = new CommentReplyNotifier();

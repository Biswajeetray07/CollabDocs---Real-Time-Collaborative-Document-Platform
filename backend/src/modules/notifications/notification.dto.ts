import { NotificationEventType, DocumentRole, WorkspaceRole, } from "../../generated/prisma/client.js";
import type { NotificationRecordWithActor } from "./notification.repository.js";
import { docAccessOverrideCreatedPayloadSchema, docAccessOverrideChangedPayloadSchema, docAccessOverrideRemovedPayloadSchema, workspaceRoleChangedPayloadSchema, workspaceInvitationReceivedPayloadSchema, commentRepliedPayloadSchema, prdPayloadSchema, } from "./notification.payload.schema.js";
import type { ZodError } from "zod";
import { AppError } from "../../errors/app.error.js";
import { logger } from "../../lib/logger.js";

/**
 * Thrown by toNotificationDTO when a persisted notification record cannot be mapped (its `data`
 * fails the event-specific schema, or its eventType is unknown to this build). Same 500 status
 * and message as before (NOTIF-01); its dedicated type lets toNotificationListDTO skip only
 * these records while every other error still propagates.
 */
export class MalformedNotificationRecordError extends AppError {
  constructor() {
    super("Failed to process notification record", 500);
    this.name = "MalformedNotificationRecordError";
  }
}

/**
 * Thrown by NotificationService when data produced inside the application fails an internal
 * notification invariant (creation input built from database rows, or the authenticated
 * recipient ID) (NOTIF-02). It is a server fault, not a client validation error: status 500
 * with a generic message and no schema details. The issue paths/codes are logged server-side.
 */
export class InternalNotificationValidationError extends AppError {
  constructor() {
    super("Failed to process notification", 500);
    this.name = "InternalNotificationValidationError";
  }
}

function logMalformedPayload(
  recordId: string,
  eventType: NotificationEventType,
  error: ZodError,
): void {
  logger.error(
    {
      notificationId: recordId,
      eventType,
      issues: error.issues.map((issue) => ({
        path: issue.path,
        code: issue.code,
      })),
    },
    "Malformed notification payload detected in database record",
  );
}

// ─── Actor Contract ───────────────────────────────────────────────────────

export interface NotificationActorDTO {
  id: string | null;
  name: string;
}

// ─── Resource References & Display Snapshots ──────────────────────────────

export interface DocumentNotificationResourcesDTO {
  workspaceId: string | null;
  workspaceName: string;
  documentId: string | null;
  documentTitle: string;
}

export interface WorkspaceNotificationResourcesDTO {
  workspaceId: string | null;
  workspaceName: string;
  documentId?: null;
  documentTitle?: null;
}

export type NotificationResourcesDTO =
  | DocumentNotificationResourcesDTO
  | WorkspaceNotificationResourcesDTO;

// ─── Discriminated DTO Variants ──────────────────────────────────────────

export interface DocAccessOverrideCreatedDTO {
  id: string;
  eventType: typeof NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED;
  title: string;
  message: string;
  actor: NotificationActorDTO;
  resources: DocumentNotificationResourcesDTO;
  metadata: {
    role: DocumentRole;
  };
  url: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface DocAccessOverrideChangedDTO {
  id: string;
  eventType: typeof NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CHANGED;
  title: string;
  message: string;
  actor: NotificationActorDTO;
  resources: DocumentNotificationResourcesDTO;
  metadata: {
    role: DocumentRole;
    previousRole: DocumentRole;
  };
  url: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface DocAccessOverrideRemovedDTO {
  id: string;
  eventType: typeof NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_REMOVED;
  title: string;
  message: string;
  actor: NotificationActorDTO;
  resources: DocumentNotificationResourcesDTO;
  metadata: {
    previousOverrideRole: DocumentRole;
    resultingInheritedRole: WorkspaceRole;
  };
  url: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export interface WorkspaceRoleChangedDTO {
  id: string;
  eventType: typeof NotificationEventType.WORKSPACE_ROLE_CHANGED;
  title: string;
  message: string;
  actor: NotificationActorDTO;
  resources: WorkspaceNotificationResourcesDTO;
  metadata: {
    role: WorkspaceRole;
    previousRole: WorkspaceRole;
  };
  url: null;
  readAt: Date | null;
  createdAt: Date;
}

export interface WorkspaceInvitationReceivedDTO {
  id: string;
  eventType: typeof NotificationEventType.WORKSPACE_INVITATION_RECEIVED;
  title: string;
  message: string;
  actor: NotificationActorDTO;
  resources: WorkspaceNotificationResourcesDTO;
  metadata: {
    invitationId: string;
    role: WorkspaceRole;
  };
  url: null;
  readAt: Date | null;
  createdAt: Date;
}

export interface CommentRepliedDTO {
  id: string;
  eventType: typeof NotificationEventType.COMMENT_REPLIED;
  title: string;
  message: string;
  actor: NotificationActorDTO;
  resources: DocumentNotificationResourcesDTO;
  metadata: {
    threadId: string;
    commentId: string;
    excerpt: string;
  };
  url: string | null;
  readAt: Date | null;
  createdAt: Date;
}

/**
 * A PRD was sent to you for approval, or a PRD you own was approved. The same for blog posts:
 * someone asks you to publish one, or yours was published.
 */
export interface PrdNotificationDTO {
  id: string;
  eventType: keyof typeof SIGN_OFF_TEXTS;
  title: string;
  message: string;
  actor: NotificationActorDTO;
  resources: DocumentNotificationResourcesDTO;
  metadata: Record<string, never>;
  url: string | null;
  readAt: Date | null;
  createdAt: Date;
}

/**
 * Approved discriminated public DTO union for all notification events.
 */
export type NotificationDTO =
  | DocAccessOverrideCreatedDTO
  | DocAccessOverrideChangedDTO
  | DocAccessOverrideRemovedDTO
  | WorkspaceRoleChangedDTO
  | WorkspaceInvitationReceivedDTO
  | CommentRepliedDTO
  | PrdNotificationDTO;

/** Title, and what the actor did to the named document. */
const SIGN_OFF_TEXTS = {
  PRD_REVIEW_REQUESTED: { title: "PRD Review Requested", action: "asked you to review" },
  PRD_APPROVED: { title: "PRD Approved", action: "approved" },
  BLOG_PUBLISH_REQUESTED: { title: "Publishing Requested", action: "asked you to publish" },
  BLOG_PUBLISHED: { title: "Blog Post Published", action: "published" },
} as const;

// ─── Mapping & Read Boundary Validation ───────────────────────────────────

/**
 * Maps a single database notification record with joined actor into the approved public NotificationDTO.
 *
 * Invariants & Guarantees:
 * 1. Actor Name Resolution: Uses actor.name dynamically, falling back to "Former member" if null,
 *    empty, or if the actor account was deleted. Never uses email.
 * 2. Payload Validation: Validates persisted JSON `data` at the read boundary using the appropriate
 *    event-specific schema. If malformed, logs server error and throws AppError(500).
 * 3. Conditional Navigation: Generates `/d/:documentId` only when both documentId and workspaceId
 *    are non-null. Otherwise null. Workspace events always output null url.
 * 4. Exact Templates: Implements approved server-derived title and message strings.
 * 5. Recipient Privacy: Excludes recipientId from the DTO.
 */
export function toNotificationDTO(
  record: NotificationRecordWithActor,
): NotificationDTO {
  const actorName =
    record.actor?.name && record.actor.name.trim().length > 0
      ? record.actor.name
      : "Former member";

  const actor: NotificationActorDTO = {
    id: record.actor?.id ?? null,
    name: actorName,
  };

  switch (record.eventType) {
    case NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CREATED: {
      const parsed = docAccessOverrideCreatedPayloadSchema.safeParse(record.data);
      if (!parsed.success) {
        logMalformedPayload(record.id, record.eventType, parsed.error);
        throw new MalformedNotificationRecordError();
      }
      const data = parsed.data;
      const url =
        record.documentId && record.workspaceId
          ? `/d/${record.documentId}`
          : null;

      return {
        id: record.id,
        eventType: record.eventType,
        title: "Document Access Granted",
        message: `${actorName} granted you ${data.role} access to "${data.documentTitle}".`,
        actor,
        resources: {
          workspaceId: record.workspaceId,
          workspaceName: data.workspaceName,
          documentId: record.documentId,
          documentTitle: data.documentTitle,
        },
        metadata: {
          role: data.role,
        },
        url,
        readAt: record.readAt,
        createdAt: record.createdAt,
      };
    }

    case NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_CHANGED: {
      const parsed = docAccessOverrideChangedPayloadSchema.safeParse(record.data);
      if (!parsed.success) {
        logMalformedPayload(record.id, record.eventType, parsed.error);
        throw new MalformedNotificationRecordError();
      }
      const data = parsed.data;
      const url =
        record.documentId && record.workspaceId
          ? `/d/${record.documentId}`
          : null;

      return {
        id: record.id,
        eventType: record.eventType,
        title: "Document Access Changed",
        message: `${actorName} changed your access to ${data.role} for "${data.documentTitle}" (was ${data.previousRole}).`,
        actor,
        resources: {
          workspaceId: record.workspaceId,
          workspaceName: data.workspaceName,
          documentId: record.documentId,
          documentTitle: data.documentTitle,
        },
        metadata: {
          role: data.role,
          previousRole: data.previousRole,
        },
        url,
        readAt: record.readAt,
        createdAt: record.createdAt,
      };
    }

    case NotificationEventType.DOCUMENT_ACCESS_OVERRIDE_REMOVED: {
      const parsed = docAccessOverrideRemovedPayloadSchema.safeParse(record.data);
      if (!parsed.success) {
        logMalformedPayload(record.id, record.eventType, parsed.error);
        throw new MalformedNotificationRecordError();
      }
      const data = parsed.data;
      const url =
        record.documentId && record.workspaceId
          ? `/d/${record.documentId}`
          : null;

      return {
        id: record.id,
        eventType: record.eventType,
        title: "Document Access Override Removed",
        message: `${actorName} removed your custom ${data.previousOverrideRole} access to "${data.documentTitle}". Your access reverted to workspace ${data.resultingInheritedRole}.`,
        actor,
        resources: {
          workspaceId: record.workspaceId,
          workspaceName: data.workspaceName,
          documentId: record.documentId,
          documentTitle: data.documentTitle,
        },
        metadata: {
          previousOverrideRole: data.previousOverrideRole,
          resultingInheritedRole: data.resultingInheritedRole,
        },
        url,
        readAt: record.readAt,
        createdAt: record.createdAt,
      };
    }

    case NotificationEventType.WORKSPACE_ROLE_CHANGED: {
      const parsed = workspaceRoleChangedPayloadSchema.safeParse(record.data);
      if (!parsed.success) {
        logMalformedPayload(record.id, record.eventType, parsed.error);
        throw new MalformedNotificationRecordError();
      }
      const data = parsed.data;

      return {
        id: record.id,
        eventType: record.eventType,
        title: "Workspace Role Changed",
        message: `${actorName} changed your role in "${data.workspaceName}" to ${data.role} (was ${data.previousRole}).`,
        actor,
        resources: {
          workspaceId: record.workspaceId,
          workspaceName: data.workspaceName,
          documentId: null,
          documentTitle: null,
        },
        metadata: {
          role: data.role,
          previousRole: data.previousRole,
        },
        url: null,
        readAt: record.readAt,
        createdAt: record.createdAt,
      };
    }

    case NotificationEventType.WORKSPACE_INVITATION_RECEIVED: {
      const parsed = workspaceInvitationReceivedPayloadSchema.safeParse(record.data);
      if (!parsed.success) {
        logMalformedPayload(record.id, record.eventType, parsed.error);
        throw new MalformedNotificationRecordError();
      }
      const data = parsed.data;

      return {
        id: record.id,
        eventType: record.eventType,
        title: "Workspace Invitation Received",
        message: `${actorName} invited you to join "${data.workspaceName}" as ${data.role}.`,
        actor,
        resources: {
          workspaceId: record.workspaceId,
          workspaceName: data.workspaceName,
          documentId: null,
          documentTitle: null,
        },
        metadata: {
          invitationId: data.invitationId,
          role: data.role,
        },
        url: null,
        readAt: record.readAt,
        createdAt: record.createdAt,
      };
    }

    case NotificationEventType.COMMENT_REPLIED: {
      const parsed = commentRepliedPayloadSchema.safeParse(record.data);
      if (!parsed.success) {
        logMalformedPayload(record.id, record.eventType, parsed.error);
        throw new MalformedNotificationRecordError();
      }
      const data = parsed.data;
      const url =
        record.documentId && record.workspaceId
          ? `/d/${record.documentId}`
          : null;

      return {
        id: record.id,
        eventType: record.eventType,
        title: "New Reply",
        message: `${actorName} replied in "${data.documentTitle}": ${data.excerpt}`,
        actor,
        resources: {
          workspaceId: record.workspaceId,
          workspaceName: data.workspaceName,
          documentId: record.documentId,
          documentTitle: data.documentTitle,
        },
        metadata: {
          threadId: data.threadId,
          commentId: data.commentId,
          excerpt: data.excerpt,
        },
        url,
        readAt: record.readAt,
        createdAt: record.createdAt,
      };
    }

    case NotificationEventType.PRD_REVIEW_REQUESTED:
    case NotificationEventType.PRD_APPROVED:
    case NotificationEventType.BLOG_PUBLISH_REQUESTED:
    case NotificationEventType.BLOG_PUBLISHED: {
      const parsed = prdPayloadSchema.safeParse(record.data);
      if (!parsed.success) {
        logMalformedPayload(record.id, record.eventType, parsed.error);
        throw new MalformedNotificationRecordError();
      }
      const data = parsed.data;
      const { title, action } = SIGN_OFF_TEXTS[record.eventType];

      return {
        id: record.id,
        eventType: record.eventType,
        title,
        message: `${actorName} ${action} "${data.documentTitle}".`,
        actor,
        resources: {
          workspaceId: record.workspaceId,
          workspaceName: data.workspaceName,
          documentId: record.documentId,
          documentTitle: data.documentTitle,
        },
        metadata: {},
        url: record.documentId && record.workspaceId ? `/d/${record.documentId}` : null,
        readAt: record.readAt,
        createdAt: record.createdAt,
      };
    }

    default: {
      logger.error(
        {
          notificationId: record.id,
          eventType: (record as { eventType: unknown }).eventType,
        },
        "Unknown notification eventType detected in database record",
      );
      throw new MalformedNotificationRecordError();
    }
  }
}

/**
 * Transforms an array of database notification records into safe, public NotificationDTOs.
 *
 * NOTIF-01: each record is mapped independently. A record that cannot be mapped
 * (MalformedNotificationRecordError — its details are already logged by toNotificationDTO) is
 * skipped and logged with its ID, so one bad row cannot fail the whole page; valid records keep
 * their relative order. Any other error is unexpected and is rethrown.
 */
export function toNotificationListDTO(
  records: NotificationRecordWithActor[],
): NotificationDTO[] {
  const items: NotificationDTO[] = [];

  for (const record of records) {
    try {
      items.push(toNotificationDTO(record));
    } catch (error) {
      if (!(error instanceof MalformedNotificationRecordError)) {
        throw error;
      }
      logger.error(
        {
          notificationId: record.id,
          eventType: (record as { eventType: unknown }).eventType,
        },
        "Skipping malformed notification record in notification list",
      );
    }
  }

  return items;
}

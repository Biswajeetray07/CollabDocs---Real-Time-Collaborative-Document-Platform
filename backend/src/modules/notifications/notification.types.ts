import {NotificationEventType,DocumentRole,WorkspaceRole,} from "../../generated/prisma/client.js";

export { NotificationEventType, DocumentRole, WorkspaceRole };

// ─── Event-Specific Data Payloads (Derived from Zod Schemas) ──────────────

import type {
  DocumentAccessOverrideCreatedPayload,
  DocumentAccessOverrideChangedPayload,
  DocumentAccessOverrideRemovedPayload,
  WorkspaceRoleChangedPayload,
  WorkspaceInvitationReceivedPayload,
  CommentRepliedPayload,
  PrdPayload,
} from "./notification.payload.schema.js";

export type {
  DocumentAccessOverrideCreatedPayload,
  DocumentAccessOverrideChangedPayload,
  DocumentAccessOverrideRemovedPayload,
  WorkspaceRoleChangedPayload,
  WorkspaceInvitationReceivedPayload,
  CommentRepliedPayload,
  PrdPayload,
};

export type NotificationPayload =
  | DocumentAccessOverrideCreatedPayload
  | DocumentAccessOverrideChangedPayload
  | DocumentAccessOverrideRemovedPayload
  | WorkspaceRoleChangedPayload
  | WorkspaceInvitationReceivedPayload
  | CommentRepliedPayload
  | PrdPayload;

// ─── Discriminated Creation Input Variants (Derived from Zod Schemas) ─────

export type {
  CreateDocAccessOverrideCreatedInput,
  CreateDocAccessOverrideChangedInput,
  CreateDocAccessOverrideRemovedInput,
  CreateWorkspaceRoleChangedInput,
  CreateWorkspaceInvitationReceivedInput,
  CreateCommentRepliedInput,
  CreateNotificationInput,
  ValidatedCreateNotificationInput,
} from "./notification.validator.js";

// ─── Repository Listing Options ───────────────────────────────────────────

import type { ValidatedNotificationCursor } from "./notification.pagination.js";

export interface ListNotificationsRepositoryOptions {
  limit: number;
  cursor?: ValidatedNotificationCursor;
  unreadOnly?: boolean;
}

import type { NotificationDTO } from "./notification.dto.js";

// ─── Service Listing Options & Result ─────────────────────────────────────

export interface ListNotificationsOptions {
  limit?: number;
  cursor?: string;
  unreadOnly?: boolean;
}

export interface ListNotificationsResult {
  items: NotificationDTO[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface UnreadCountResult {
  unreadCount: number;
}

export interface MarkAllAsReadResult {
  updatedCount: number;
}

// ─── Public DTO Re-exports ────────────────────────────────────────────────

export type {
  NotificationActorDTO,
  DocumentNotificationResourcesDTO,
  WorkspaceNotificationResourcesDTO,
  NotificationResourcesDTO,
  DocAccessOverrideCreatedDTO,
  DocAccessOverrideChangedDTO,
  DocAccessOverrideRemovedDTO,
  WorkspaceRoleChangedDTO,
  WorkspaceInvitationReceivedDTO,
  CommentRepliedDTO,
  PrdNotificationDTO,
  NotificationDTO,
} from "./notification.dto.js";


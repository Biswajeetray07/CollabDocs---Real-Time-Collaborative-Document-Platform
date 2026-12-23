import type { DocumentRole } from '@/features/sharing/types'
import type { WorkspaceRole } from '@/features/workspaces/types'

/*
 * Notifications as the server sends them (backend notification.dto.ts), in the list and in the
 * live `notification:created` event. The server's own title, message and url are not shown:
 * labels.ts words each kind and links it to the right page here.
 */

/** Who did it; id null and a placeholder name if that account was deleted. */
export interface NotificationActor {
  id: string | null
  name: string
}

/** Names as they were when it happened (still readable after a rename or deletion). */
export interface DocumentNotificationResources {
  workspaceId: string | null
  workspaceName: string
  documentId: string | null
  documentTitle: string
}

export interface WorkspaceNotificationResources {
  workspaceId: string | null
  workspaceName: string
  documentId?: null
  documentTitle?: null
}

interface NotificationBase<Type extends string, Resources, Metadata> {
  id: string
  eventType: Type
  title: string
  message: string
  actor: NotificationActor
  resources: Resources
  metadata: Metadata
  url: string | null
  readAt: string | null
  createdAt: string
}

export type AppNotification =
  | NotificationBase<
      'DOCUMENT_ACCESS_OVERRIDE_CREATED',
      DocumentNotificationResources,
      { role: DocumentRole }
    >
  | NotificationBase<
      'DOCUMENT_ACCESS_OVERRIDE_CHANGED',
      DocumentNotificationResources,
      { role: DocumentRole; previousRole: DocumentRole }
    >
  | NotificationBase<
      'DOCUMENT_ACCESS_OVERRIDE_REMOVED',
      DocumentNotificationResources,
      { previousOverrideRole: DocumentRole; resultingInheritedRole: WorkspaceRole }
    >
  | NotificationBase<
      'WORKSPACE_ROLE_CHANGED',
      WorkspaceNotificationResources,
      { role: WorkspaceRole; previousRole: WorkspaceRole }
    >
  | NotificationBase<
      'WORKSPACE_INVITATION_RECEIVED',
      WorkspaceNotificationResources,
      { invitationId: string; role: WorkspaceRole }
    >
  | NotificationBase<
      'COMMENT_REPLIED',
      DocumentNotificationResources,
      { threadId: string; commentId: string; excerpt: string }
    >
  | NotificationBase<
      'PRD_REVIEW_REQUESTED' | 'PRD_APPROVED' | 'BLOG_PUBLISH_REQUESTED' | 'BLOG_PUBLISHED',
      DocumentNotificationResources,
      Record<string, never>
    >

export type NotificationEventType = AppNotification['eventType']

export const NOTIFICATION_EVENT_TYPES: readonly NotificationEventType[] = [
  'DOCUMENT_ACCESS_OVERRIDE_CREATED',
  'DOCUMENT_ACCESS_OVERRIDE_CHANGED',
  'DOCUMENT_ACCESS_OVERRIDE_REMOVED',
  'WORKSPACE_ROLE_CHANGED',
  'WORKSPACE_INVITATION_RECEIVED',
  'COMMENT_REPLIED',
  'PRD_REVIEW_REQUESTED',
  'PRD_APPROVED',
  'BLOG_PUBLISH_REQUESTED',
  'BLOG_PUBLISHED',
]

/** GET /notifications: newest first. */
export interface NotificationPage {
  items: AppNotification[]
  nextCursor: string | null
  hasMore: boolean
}

/** Which notifications a list shows. */
export type NotificationFilter = 'all' | 'unread'

export const NOTIFICATION_FILTERS: readonly NotificationFilter[] = ['all', 'unread']

/** Per page (the server allows 1-50). */
export const NOTIFICATIONS_PAGE_SIZE = 20

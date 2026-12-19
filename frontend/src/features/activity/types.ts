/*
 * The workspace activity feed as the server sends it (backend activity.dto.ts). `data` holds
 * names as they were when it happened, so deleted items still read properly; labels.ts words
 * each type.
 */

export type ActivityType =
  | 'DOCUMENT_CREATED'
  | 'DOCUMENT_RENAMED'
  | 'DOCUMENT_MOVED'
  | 'DOCUMENT_DELETED'
  | 'VERSION_SAVED'
  | 'VERSION_RESTORED'
  | 'VERSION_DELETED'
  | 'FOLDER_CREATED'
  | 'FOLDER_RENAMED'
  | 'FOLDER_MOVED'
  | 'FOLDER_DELETED'
  | 'MEMBER_JOINED'
  | 'MEMBER_REMOVED'
  | 'MEMBER_LEFT'
  | 'MEMBER_ROLE_CHANGED'
  | 'OWNERSHIP_TRANSFERRED'
  | 'COMMENT_ADDED'

export interface ActivityUser {
  id: string
  name: string | null
}

export interface ActivityEvent {
  id: string
  /** One of ActivityType; a type this version of the app doesn't know yet gets a plain fallback. */
  type: string
  createdAt: string
  /** Who did it; null if that account has since been deleted. */
  actor: ActivityUser | null
  /** The member an event is about (joined, removed, role changed...). */
  subjectUser: ActivityUser | null
  /** Set while the document/folder still exists. */
  documentId: string | null
  folderId: string | null
  data: Record<string, unknown>
}

/** GET /workspaces/:id/activity: newest first. */
export interface ActivityPage {
  items: ActivityEvent[]
  nextCursor: string | null
  hasMore: boolean
}

/** Per page on the activity page (the server allows 1-50). */
export const ACTIVITY_PAGE_SIZE = 30
/** Events on the overview card. */
export const ACTIVITY_PREVIEW_SIZE = 8

import { PANEL_PARAM, THREAD_PARAM } from '@/features/documents/panels'
import { accessLabels, inheritedAccess } from '@/features/sharing/labels'
import { roleLabels } from '@/features/workspaces/permissions'
import type { AppNotification } from './types'

export interface NotificationText {
  /** One sentence: who did what. */
  summary: string
  /** The change, or the start of the reply. */
  detail: string
}

/** How a notification reads, in the inbox and in the toast when it arrives. */
export function describeNotification(notification: AppNotification): NotificationText {
  const who = notification.actor.name
  switch (notification.eventType) {
    case 'DOCUMENT_ACCESS_OVERRIDE_CREATED':
      return {
        summary: `${who} shared “${notification.resources.documentTitle}” with you`,
        detail: accessLabels[notification.metadata.role],
      }
    case 'DOCUMENT_ACCESS_OVERRIDE_CHANGED':
      return {
        summary: `${who} changed your access to “${notification.resources.documentTitle}”`,
        detail: `${accessLabels[notification.metadata.previousRole]} → ${accessLabels[notification.metadata.role]}`,
      }
    case 'DOCUMENT_ACCESS_OVERRIDE_REMOVED':
      return {
        summary: `${who} removed your access setting on “${notification.resources.documentTitle}”`,
        detail: `Back to your workspace access: ${accessLabels[inheritedAccess(notification.metadata.resultingInheritedRole)]}`,
      }
    case 'WORKSPACE_ROLE_CHANGED':
      return {
        summary: `${who} changed your role in ${notification.resources.workspaceName}`,
        detail: `${roleLabels[notification.metadata.previousRole]} → ${roleLabels[notification.metadata.role]}`,
      }
    case 'WORKSPACE_INVITATION_RECEIVED':
      return {
        summary: `${who} invited you to ${notification.resources.workspaceName}`,
        detail: `As ${roleLabels[notification.metadata.role]}`,
      }
    case 'COMMENT_REPLIED':
      return {
        summary: `${who} replied in “${notification.resources.documentTitle}”`,
        detail: notification.metadata.excerpt,
      }
    case 'PRD_REVIEW_REQUESTED':
      return {
        summary: `${who} asked you to review “${notification.resources.documentTitle}”`,
        detail: 'Read it, then approve it at the top of the PRD',
      }
    case 'PRD_APPROVED':
      return {
        summary: `${who} approved “${notification.resources.documentTitle}”`,
        detail: 'You are its owner',
      }
    case 'BLOG_PUBLISH_REQUESTED':
      return {
        summary: `${who} asked you to publish “${notification.resources.documentTitle}”`,
        detail: 'Read it, then publish it at the top of the post',
      }
    case 'BLOG_PUBLISHED':
      return {
        summary: `${who} published “${notification.resources.documentTitle}”`,
        detail: 'Its public link is at the top of the post',
      }
  }
}

/**
 * Where opening it goes; null when there is nowhere to go (the workspace or document was
 * deleted since).
 */
export function notificationLink(notification: AppNotification): string | null {
  const { workspaceId } = notification.resources
  switch (notification.eventType) {
    case 'WORKSPACE_INVITATION_RECEIVED':
      return `/invitations/${encodeURIComponent(notification.metadata.invitationId)}`
    case 'WORKSPACE_ROLE_CHANGED':
      return workspaceId ? `/w/${workspaceId}` : null
    case 'COMMENT_REPLIED': {
      const page = documentPath(workspaceId, notification.resources.documentId)
      if (!page) return null
      const params = new URLSearchParams({
        [PANEL_PARAM]: 'comments',
        [THREAD_PARAM]: notification.metadata.threadId,
      })
      return `${page}?${params}`
    }
    default:
      return documentPath(workspaceId, notification.resources.documentId)
  }
}

function documentPath(workspaceId: string | null, documentId: string | null): string | null {
  return workspaceId && documentId ? `/w/${workspaceId}/d/${documentId}` : null
}

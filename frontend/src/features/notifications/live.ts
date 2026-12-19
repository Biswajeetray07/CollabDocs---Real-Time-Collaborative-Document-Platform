import type { QueryClient } from '@tanstack/react-query'
import { matchPath } from 'react-router'
import type { ToastApi } from '@/components/ui/toast-context'
import { getOpenPanelNow } from '@/components/layout/panels'
import { memberKeys } from '@/features/members/queries'
import { sharingKeys } from '@/features/sharing/queries'
import { addNotification } from './cache'
import { describeNotification } from './labels'
import {
  NOTIFICATION_EVENT_TYPES,
  type AppNotification,
  type NotificationEventType,
} from './types'

const ACCESS_EVENTS: ReadonlySet<NotificationEventType> = new Set([
  'DOCUMENT_ACCESS_OVERRIDE_CREATED',
  'DOCUMENT_ACCESS_OVERRIDE_CHANGED',
  'DOCUMENT_ACCESS_OVERRIDE_REMOVED',
])

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** The event's payload, if it has the shape of a notification we know. */
function asNotification(payload: unknown): AppNotification | null {
  if (!isRecord(payload)) return null
  const { id, eventType, createdAt, actor, resources, metadata } = payload
  if (
    typeof id !== 'string' ||
    typeof createdAt !== 'string' ||
    !NOTIFICATION_EVENT_TYPES.includes(eventType as NotificationEventType) ||
    !isRecord(actor) ||
    typeof actor.name !== 'string' ||
    !isRecord(resources) ||
    !isRecord(metadata)
  ) {
    return null
  }
  return payload as unknown as AppNotification
}

/**
 * `notification:created`: someone did something that concerns you. It goes first in the
 * inbox, the bell counts it, whatever it changed reloads, and a toast says what happened.
 */
export function handleNotification(
  payload: unknown,
  context: { queryClient: QueryClient; toast: ToastApi },
) {
  const notification = asNotification(payload)
  if (!notification) return
  const { queryClient, toast } = context

  addNotification(queryClient, notification)

  if (ACCESS_EVENTS.has(notification.eventType)) {
    // The document's permission (if it is open) and "Shared with you".
    const { workspaceId, documentId } = notification.resources
    if (workspaceId && documentId) {
      void queryClient.invalidateQueries({ queryKey: sharingKeys.access(workspaceId, documentId) })
    }
    void queryClient.invalidateQueries({ queryKey: sharingKeys.sharedWithMe() })
  }
  if (notification.eventType === 'WORKSPACE_INVITATION_RECEIVED') {
    void queryClient.invalidateQueries({ queryKey: memberKeys.receivedInvitations() })
  }

  if (alreadyOnScreen(notification)) return
  const { summary, detail } = describeNotification(notification)
  toast.show({ tone: 'info', title: summary, description: detail })
}

/** A reply in a document whose comments are open right now: it appears there by itself. */
function alreadyOnScreen(notification: AppNotification): boolean {
  if (notification.eventType !== 'COMMENT_REPLIED') return false
  const open = matchPath('/w/:workspaceId/d/:documentId', window.location.pathname)
  return (
    open?.params.documentId === notification.resources.documentId &&
    getOpenPanelNow() === 'comments'
  )
}

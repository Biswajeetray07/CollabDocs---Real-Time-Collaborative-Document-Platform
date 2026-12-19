import { useEffect, useEffectEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { useToast } from '@/components/ui/toast-context'
import { handleNotification } from '@/features/notifications/live'
import { keepAccessTokenFresh } from '@/lib/api/keep-token-fresh'
import { liveSocket, openLiveConnection } from './socket'
import {
  MEMBERSHIP_REVOKED_EVENT,
  NOTIFICATION_CREATED_EVENT,
  WORKSPACE_CHANGED_EVENT,
  createWorkspaceChangeHandler,
  handleMembershipRevoked,
  reloadAfterReconnect,
} from './workspace-events'

/**
 * Runs while signed in (mounted by RequireAuth, loaded lazily so signed-out pages never download
 * the socket client): keeps the access token fresh, keeps the live connection open, and applies
 * workspace events to the cached data. Renders nothing.
 */
export default function LiveSession() {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const toast = useToast()

  const onMembershipRevoked = useEffectEvent((payload: unknown) => {
    handleMembershipRevoked(payload, { queryClient, navigate, toast })
  })
  const onNotification = useEffectEvent((payload: unknown) => {
    handleNotification(payload, { queryClient, toast })
  })

  useEffect(() => keepAccessTokenFresh(), [])

  useEffect(() => {
    const changes = createWorkspaceChangeHandler(queryClient)
    const onRevoked = (payload: unknown) => onMembershipRevoked(payload)
    const onNotified = (payload: unknown) => onNotification(payload)

    liveSocket.on(WORKSPACE_CHANGED_EVENT, changes.handle)
    liveSocket.on(MEMBERSHIP_REVOKED_EVENT, onRevoked)
    liveSocket.on(NOTIFICATION_CREATED_EVENT, onNotified)
    const close = openLiveConnection({ onReconnected: () => reloadAfterReconnect(queryClient) })

    return () => {
      close()
      liveSocket.off(WORKSPACE_CHANGED_EVENT, changes.handle)
      liveSocket.off(MEMBERSHIP_REVOKED_EVENT, onRevoked)
      liveSocket.off(NOTIFICATION_CREATED_EVENT, onNotified)
      changes.dispose()
    }
  }, [queryClient])

  return null
}

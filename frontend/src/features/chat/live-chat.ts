import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useCurrentUser } from '@/features/auth/session'
import { liveSocket, type AckResult } from '@/features/realtime/socket'
import { bumpUnread, upsertMessage } from './cache'
import { chatKeys } from './queries'
import type { ChatMessage } from './types'

const CREATED_EVENT = 'chat:message:created'
const DELETED_EVENT = 'chat:message:deleted'
const ACK_TIMEOUT_MS = 10_000

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

/** The message in an event for this workspace, if it looks like one. */
function messageIn(payload: unknown, workspaceId: string): ChatMessage | null {
  if (!isRecord(payload) || payload.workspaceId !== workspaceId) return null
  const message = payload.message
  if (!isRecord(message) || typeof message.id !== 'string' || typeof message.createdAt !== 'string') {
    return null
  }
  return message as unknown as ChatMessage
}

/**
 * While a workspace is open, this tab is in its chat room: new and deleted messages reach the
 * cached chat and the unread count, whether the chat is open or not. Rooms are forgotten when
 * the connection drops, so it joins again on every reconnect, then reloads what it missed.
 */
export function useLiveChat(workspaceId: string) {
  const queryClient = useQueryClient()
  const meId = useCurrentUser().id

  useEffect(() => {
    let joinedBefore = false

    const join = () => {
      liveSocket
        .timeout(ACK_TIMEOUT_MS)
        .emitWithAck('chat:join', { workspaceId })
        .then(
          (result: AckResult<unknown>) => {
            if (!result.success) return
            // Messages sent while the connection was down: fetch them now that new ones arrive.
            if (joinedBefore) void queryClient.invalidateQueries({ queryKey: chatKeys.all(workspaceId) })
            joinedBefore = true
          },
          // No answer: the connection dropped, and the next connect joins again.
          () => {},
        )
    }

    const onCreated = (payload: unknown) => {
      const message = messageIn(payload, workspaceId)
      if (!message) return
      const added = upsertMessage(queryClient, workspaceId, message)
      // Others' new messages count until read (the open chat marks them read itself).
      if (added && message.sender?.id !== meId) bumpUnread(queryClient, workspaceId)
    }

    const onDeleted = (payload: unknown) => {
      const message = messageIn(payload, workspaceId)
      if (!message) return
      upsertMessage(queryClient, workspaceId, message)
      // A deleted message no longer counts as unread.
      if (message.sender?.id !== meId) {
        void queryClient.invalidateQueries({ queryKey: chatKeys.unread(workspaceId) })
      }
    }

    liveSocket.on('connect', join)
    liveSocket.on(CREATED_EVENT, onCreated)
    liveSocket.on(DELETED_EVENT, onDeleted)
    if (liveSocket.connected) join()

    return () => {
      liveSocket.off('connect', join)
      liveSocket.off(CREATED_EVENT, onCreated)
      liveSocket.off(DELETED_EVENT, onDeleted)
      if (liveSocket.connected) liveSocket.emit('chat:leave', { workspaceId })
    }
  }, [queryClient, workspaceId, meId])
}

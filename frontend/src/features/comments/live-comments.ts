import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { liveSocket } from '@/features/realtime/socket'
import { applyComment, forgetComment } from './cache'
import type { DocumentComment } from './types'

/*
 * Server events for a document open in the editor (its live session joined it). Everyone with
 * it open gets them, the author's own tabs included; they are applied by id, so a comment never
 * shows twice. Missed events (offline) are made up for by the reload after rejoining.
 */
const CREATED = 'comment:created'
const UPDATED = 'comment:updated'
const DELETED = 'comment:deleted'

interface ChangedPayload {
  documentId: string
  comment: DocumentComment
}

interface DeletedPayload {
  documentId: string
  commentId: string
}

function isChanged(payload: unknown): payload is ChangedPayload {
  const value = payload as Partial<ChangedPayload> | null
  return (
    typeof value?.documentId === 'string' &&
    typeof value.comment?.id === 'string' &&
    typeof value.comment.createdAt === 'string' &&
    typeof value.comment.author === 'object' &&
    value.comment.author !== null
  )
}

function isDeleted(payload: unknown): payload is DeletedPayload {
  const value = payload as Partial<DeletedPayload> | null
  return typeof value?.documentId === 'string' && typeof value.commentId === 'string'
}

/** Keeps the document's cached comments in step with everyone's changes. */
export function useLiveComments(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()

  useEffect(() => {
    const onCreated = (payload: unknown) => {
      if (!isChanged(payload) || payload.documentId !== documentId) return
      applyComment(queryClient, workspaceId, documentId, payload.comment, 'created')
    }
    const onUpdated = (payload: unknown) => {
      if (!isChanged(payload) || payload.documentId !== documentId) return
      applyComment(queryClient, workspaceId, documentId, payload.comment, 'updated')
    }
    const onDeleted = (payload: unknown) => {
      if (!isDeleted(payload) || payload.documentId !== documentId) return
      forgetComment(queryClient, workspaceId, documentId, payload.commentId)
    }

    liveSocket.on(CREATED, onCreated)
    liveSocket.on(UPDATED, onUpdated)
    liveSocket.on(DELETED, onDeleted)
    return () => {
      liveSocket.off(CREATED, onCreated)
      liveSocket.off(UPDATED, onUpdated)
      liveSocket.off(DELETED, onDeleted)
    }
  }, [queryClient, workspaceId, documentId])
}

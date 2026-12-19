import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useCurrentUser } from '@/features/auth/session'
import { isApiError } from '@/lib/api/api-error'
import { commentsApi } from './api'
import { applyComment, forgetComment, snapshotComments } from './cache'
import { commentKeys } from './queries'
import type { CommentThread, DocumentComment, NewComment } from './types'

/*
 * Posting waits for the server: the new comment needs its real id, and the live event for it
 * may arrive first (both are applied by id, so it shows once). Editing, deleting and resolving
 * show at once and are put back if the server refuses; a 404 means it is already gone.
 */

function useComments(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  return {
    queryClient,
    apply: (comment: DocumentComment, change: 'created' | 'updated') =>
      applyComment(queryClient, workspaceId, documentId, comment, change),
    forget: (commentId: string) => forgetComment(queryClient, workspaceId, documentId, commentId),
    /** Stops loads in flight (their answer would undo the change) and returns an undo. */
    prepare: async () => {
      await queryClient.cancelQueries({ queryKey: commentKeys.all(workspaceId, documentId) })
      return snapshotComments(queryClient, workspaceId, documentId)
    },
  }
}

/** Starts a conversation (general, or on some text) or replies to one. */
export function useAddComment(workspaceId: string, documentId: string) {
  const { apply } = useComments(workspaceId, documentId)
  return useMutation({
    mutationFn: (comment: NewComment) => commentsApi.create(documentId, comment),
    onSuccess: (comment) => apply(comment, 'created'),
  })
}

export function useEditComment(workspaceId: string, documentId: string) {
  const { apply, forget, prepare } = useComments(workspaceId, documentId)
  return useMutation({
    mutationFn: ({ comment, content }: { comment: DocumentComment; content: string }) =>
      commentsApi.update(comment.id, content),
    onMutate: async ({ comment, content }) => {
      const undo = await prepare()
      apply({ ...comment, content, editedAt: new Date().toISOString() }, 'updated')
      return { undo }
    },
    onSuccess: (saved) => apply(saved, 'updated'),
    onError: (error, { comment }, context) => {
      if (isApiError(error) && error.status === 404) forget(comment.id)
      else context?.undo()
    },
  })
}

export function useDeleteComment(workspaceId: string, documentId: string) {
  const { forget, prepare } = useComments(workspaceId, documentId)
  return useMutation({
    mutationFn: (comment: DocumentComment) => commentsApi.remove(comment.id),
    onMutate: async (comment) => {
      const undo = await prepare()
      forget(comment.id)
      return { undo }
    },
    onError: (error, _comment, context) => {
      if (!(isApiError(error) && error.status === 404)) context?.undo()
    },
  })
}

export function useResolveThread(workspaceId: string, documentId: string) {
  const { apply, forget, prepare } = useComments(workspaceId, documentId)
  const me = useCurrentUser()
  return useMutation({
    mutationFn: ({ thread, resolved }: { thread: CommentThread; resolved: boolean }) =>
      commentsApi.resolve(thread.id, resolved),
    onMutate: async ({ thread, resolved }) => {
      const undo = await prepare()
      apply(
        resolved
          ? {
              ...thread,
              resolvedAt: new Date().toISOString(),
              resolvedBy: { id: me.id, name: me.name, email: me.email },
            }
          : { ...thread, resolvedAt: null, resolvedBy: null },
        'updated',
      )
      return { undo }
    },
    onSuccess: (saved) => apply(saved, 'updated'),
    onError: (error, { thread }, context) => {
      if (isApiError(error) && error.status === 404) forget(thread.id)
      else context?.undo()
    },
  })
}

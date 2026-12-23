import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { documentKeys } from '@/features/documents/queries'
import { useChangeQueue } from '@/features/documents/use-change-queue'
import { liveSocket } from '@/features/realtime/socket'
import { blogApi } from './api'
import type { BlogChanges, BlogDetails } from './types'

/** Under the document's key: deleting the document or leaving the workspace clears it too. */
export const blogKey = (workspaceId: string, documentId: string) =>
  [...documentKeys.document(workspaceId, documentId), 'blog'] as const

/** Someone changed the post's summary or tags, or published it. */
const BLOG_CHANGED = 'blog:changed'

/** While a post is published and unchanged, how often to check whether it was edited. */
const EDITED_CHECK_MS = 10_000

/** The post's summary, tags, author and publishing status, kept current while it is open. */
export function useBlogDetails(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()

  useEffect(() => {
    const onChanged = (payload: unknown) => {
      if ((payload as { documentId?: unknown } | null)?.documentId !== documentId) return
      const key = blogKey(workspaceId, documentId)
      // While saving here, a reload would miss the changes still waiting; the last save reloads.
      if (queryClient.isMutating({ mutationKey: key }) > 0) return
      void queryClient.invalidateQueries({ queryKey: key })
    }
    liveSocket.on(BLOG_CHANGED, onChanged)
    return () => {
      liveSocket.off(BLOG_CHANGED, onChanged)
    }
  }, [queryClient, workspaceId, documentId])

  return useQuery({
    queryKey: blogKey(workspaceId, documentId),
    queryFn: async ({ signal, queryKey }) => {
      const details = await blogApi.get(workspaceId, documentId, signal)
      // Whatever started this reload (the check below, coming back to the window): while a change
      // is being saved its answer may be older than what is shown. The last save reloads again.
      const shown = queryClient.getQueryData<BlogDetails>(queryKey)
      return shown && queryClient.isMutating({ mutationKey: queryKey }) > 0 ? shown : details
    },
    // Typing sends no event of its own, so a published post is checked for edits.
    refetchInterval: ({ state }) =>
      state.data?.published && !state.data.published.editedSince ? EDITED_CHECK_MS : false,
  })
}

/** Changes the summary or tags; shown at once, and put back if the server refuses. */
export function useUpdateBlog(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const key = blogKey(workspaceId, documentId)
  const { options } = useChangeQueue(key)

  return useMutation({
    ...options,
    mutationFn: (changes: BlogChanges) => blogApi.update(workspaceId, documentId, changes),
    onMutate: async (changes) => {
      // A reload already on its way could bring the old details back.
      await queryClient.cancelQueries({ queryKey: key })
      queryClient.setQueryData<BlogDetails>(key, (details) => details && { ...details, ...changes })
    },
    onError: (error) => {
      toast.error("Couldn't save the change", describeError(error))
    },
  })
}

export type PublishAction = 'requestPublish' | 'withdrawRequest' | 'publish' | 'unpublish'

const failed: Record<PublishAction, string> = {
  requestPublish: "Couldn't ask for publishing",
  withdrawRequest: "Couldn't withdraw the request",
  publish: "Couldn't publish it",
  unpublish: "Couldn't unpublish it",
}

/** Publishing, and asking for it; the server answers with the details as they are now. */
export function usePublishAction(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const key = blogKey(workspaceId, documentId)
  const { isLast, options } = useChangeQueue(key)

  return useMutation({
    ...options,
    mutationFn: (action: PublishAction) => blogApi[action](workspaceId, documentId),
    onSuccess: async (details) => {
      // A reload already on its way could bring back the old status.
      await queryClient.cancelQueries({ queryKey: key })
      if (isLast()) queryClient.setQueryData<BlogDetails>(key, details)
    },
    onError: (error, action) => {
      toast.error(failed[action], describeError(error))
    },
  })
}
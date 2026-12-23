import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { documentKeys } from '@/features/documents/queries'
import { useChangeQueue } from '@/features/documents/use-change-queue'
import { liveSocket } from '@/features/realtime/socket'
import { resumeApi } from './api'
import type { ResumeDetails } from './types'

/** Under the document's key: deleting the document or leaving the workspace clears it too. */
const resumeKey = (workspaceId: string, documentId: string) =>
  [...documentKeys.document(workspaceId, documentId), 'resume'] as const

/** Someone changed the resume's name, contact details or design. */
const RESUME_CHANGED = 'resume:changed'

/** The resume's name, contact details and design, kept current while it is open. */
export function useResumeDetails(
  workspaceId: string,
  documentId: string,
  { enabled }: { enabled: boolean },
) {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!enabled) return
    const onChanged = (payload: unknown) => {
      if ((payload as { documentId?: unknown } | null)?.documentId !== documentId) return
      const key = resumeKey(workspaceId, documentId)
      // While saving here, a reload would miss the changes still waiting; the last save reloads.
      if (queryClient.isMutating({ mutationKey: key }) > 0) return
      void queryClient.invalidateQueries({ queryKey: key })
    }
    liveSocket.on(RESUME_CHANGED, onChanged)
    return () => {
      liveSocket.off(RESUME_CHANGED, onChanged)
    }
  }, [queryClient, workspaceId, documentId, enabled])

  return useQuery({
    queryKey: resumeKey(workspaceId, documentId),
    queryFn: async ({ signal, queryKey }) => {
      const details = await resumeApi.get(workspaceId, documentId, signal)
      // While a change is being saved this answer may be older than what is shown.
      const shown = queryClient.getQueryData<ResumeDetails>(queryKey)
      return shown && queryClient.isMutating({ mutationKey: queryKey }) > 0 ? shown : details
    },
    enabled,
  })
}

/** Changes them; shown at once, and put back if the server refuses. */
export function useUpdateResume(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const key = resumeKey(workspaceId, documentId)
  const { options } = useChangeQueue(key)

  return useMutation({
    ...options,
    mutationFn: (changes: Partial<ResumeDetails>) =>
      resumeApi.update(workspaceId, documentId, changes),
    onMutate: async (changes) => {
      // A reload already on its way could bring the old details back.
      await queryClient.cancelQueries({ queryKey: key })
      queryClient.setQueryData<ResumeDetails>(
        key,
        (details) => details && { ...details, ...changes },
      )
    },
    onError: (error) => {
      toast.error("Couldn't save the change", describeError(error))
    },
  })
}

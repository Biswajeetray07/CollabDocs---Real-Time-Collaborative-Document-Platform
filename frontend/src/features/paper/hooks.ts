import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { documentKeys } from '@/features/documents/queries'
import { useChangeQueue } from '@/features/documents/use-change-queue'
import { liveSocket } from '@/features/realtime/socket'
import { paperApi, type PaperChanges, type SourceChange } from './api'
import type { PaperDetails, SourceInput } from './types'

/** Under the document's key: deleting the document or leaving the workspace clears it too. */
export const paperKey = (workspaceId: string, documentId: string) =>
  [...documentKeys.document(workspaceId, documentId), 'paper'] as const

/** Someone changed the paper's format, authors or keywords. */
const PAPER_CHANGED = 'paper:changed'

/** The paper's format, authors and keywords, kept current while it is open. */
export function usePaperDetails(
  workspaceId: string,
  documentId: string,
  { enabled }: { enabled: boolean },
) {
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!enabled) return
    const onChanged = (payload: unknown) => {
      if ((payload as { documentId?: unknown } | null)?.documentId !== documentId) return
      const key = paperKey(workspaceId, documentId)
      // While saving here, a reload would miss the changes still waiting; the last save reloads.
      if (queryClient.isMutating({ mutationKey: key }) > 0) return
      void queryClient.invalidateQueries({ queryKey: key })
    }
    liveSocket.on(PAPER_CHANGED, onChanged)
    return () => {
      liveSocket.off(PAPER_CHANGED, onChanged)
    }
  }, [queryClient, workspaceId, documentId, enabled])

  return useQuery({
    queryKey: paperKey(workspaceId, documentId),
    queryFn: async ({ signal, queryKey }) => {
      const details = await paperApi.get(workspaceId, documentId, signal)
      // While a change is being saved this answer may be older than what is shown.
      const shown = queryClient.getQueryData<PaperDetails>(queryKey)
      return shown && queryClient.isMutating({ mutationKey: queryKey }) > 0 ? shown : details
    },
    enabled,
  })
}

/** Changes them; shown at once, and put back if the server refuses. */
export function useUpdatePaper(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const key = paperKey(workspaceId, documentId)
  const { options } = useChangeQueue(key)

  return useMutation({
    ...options,
    mutationFn: (changes: PaperChanges) => paperApi.update(workspaceId, documentId, changes),
    onMutate: async (changes) => {
      // A reload already on its way could bring the old details back.
      await queryClient.cancelQueries({ queryKey: key })
      queryClient.setQueryData<PaperDetails>(key, (details) => details && { ...details, ...changes })
    },
    onError: (error) => {
      toast.error("Couldn't save the change", describeError(error))
    },
  })
}

/** Adding (id null), changing and deleting one of the paper's sources, or adding a whole list. */
export function useSourceChanges(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  const key = paperKey(workspaceId, documentId)
  const { options } = useChangeQueue(key)

  // Only the sources: a change of the format may be waiting, and is shown already.
  const onSuccess = ({ sources }: Pick<SourceChange, 'sources'>) => {
    queryClient.setQueryData<PaperDetails>(key, (details) => details && { ...details, sources })
  }
  const save = useMutation({
    ...options,
    mutationFn: ({ id, source }: { id: string | null; source: SourceInput }) =>
      paperApi.saveSource(workspaceId, documentId, id, source),
    onSuccess,
  })
  const remove = useMutation({
    ...options,
    mutationFn: (id: string) => paperApi.deleteSource(workspaceId, documentId, id),
    onSuccess,
  })
  const addAll = useMutation({
    ...options,
    mutationFn: (sources: SourceInput[]) => paperApi.addSources(workspaceId, documentId, sources),
    onSuccess,
  })
  return { save, remove, addAll }
}

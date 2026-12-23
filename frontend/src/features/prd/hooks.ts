import { useEffect } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { documentKeys } from '@/features/documents/queries'
import { liveSocket } from '@/features/realtime/socket'
import { versionKeys } from '@/features/versions/queries'
import { prdApi } from './api'
import type { PrdChanges, PrdDetails } from './types'

/** Under the document's key: deleting the document or leaving the workspace clears it too. */
const prdKey = (workspaceId: string, documentId: string) =>
  [...documentKeys.document(workspaceId, documentId), 'prd'] as const

/** While a PRD is approved and unchanged, how often to check whether it was edited. */
const EDITED_CHECK_MS = 10_000

/** Someone changed the PRD's owner, date, review request or approval. */
const PRD_CHANGED = 'prd:changed'

/** The PRD's owner, target date and approval, kept current while it is open. */
export function usePrdDetails(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()

  useEffect(() => {
    const onChanged = (payload: unknown) => {
      if ((payload as { documentId?: unknown } | null)?.documentId !== documentId) return
      void queryClient.invalidateQueries({ queryKey: prdKey(workspaceId, documentId) })
      // An approval saved a version.
      void queryClient.invalidateQueries({ queryKey: versionKeys.list(workspaceId, documentId) })
    }
    liveSocket.on(PRD_CHANGED, onChanged)
    return () => {
      liveSocket.off(PRD_CHANGED, onChanged)
    }
  }, [queryClient, workspaceId, documentId])

  return useQuery({
    queryKey: prdKey(workspaceId, documentId),
    queryFn: ({ signal }) => prdApi.get(workspaceId, documentId, signal),
    // Typing sends no event of its own, so an approved PRD is checked for edits.
    refetchInterval: ({ state }) =>
      state.data?.approval && !state.data.approval.editedSince ? EDITED_CHECK_MS : false,
  })
}

export type PrdAction =
  | { kind: 'update'; changes: PrdChanges }
  | { kind: 'requestReview' | 'withdrawReview' | 'approve' | 'removeApproval' }

function run(workspaceId: string, documentId: string, action: PrdAction): Promise<PrdDetails> {
  return action.kind === 'update'
    ? prdApi.update(workspaceId, documentId, action.changes)
    : prdApi[action.kind](workspaceId, documentId)
}

const failed: Record<PrdAction['kind'], string> = {
  update: "Couldn't save the change",
  requestReview: "Couldn't send it for review",
  withdrawReview: "Couldn't withdraw the review",
  approve: "Couldn't approve it",
  removeApproval: "Couldn't remove the approval",
}

/** Every change to a PRD's details; the server answers with all of them as they are now. */
export function usePrdAction(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const key = prdKey(workspaceId, documentId)

  return useMutation({
    mutationFn: (action: PrdAction) => run(workspaceId, documentId, action),
    // A reload already on its way could bring back the old details after the answer.
    onMutate: () => queryClient.cancelQueries({ queryKey: key }),
    onSuccess: async (details, action) => {
      await queryClient.cancelQueries({ queryKey: key })
      queryClient.setQueryData<PrdDetails>(key, details)
      if (action.kind === 'approve') {
        void queryClient.invalidateQueries({ queryKey: versionKeys.list(workspaceId, documentId) })
      }
    },
    onError: (error, action) => {
      void queryClient.invalidateQueries({ queryKey: key })
      toast.error(failed[action.kind], describeError(error))
    },
  })
}

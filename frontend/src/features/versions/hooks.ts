import { useMutation, useQueryClient } from '@tanstack/react-query'
import { documentKeys } from '@/features/documents/queries'
import { versionsApi } from './api'
import { versionKeys } from './queries'

/** Saves the current content as a version (named, or not). */
export function useSaveVersion(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (name: string) => versionsApi.save(documentId, name),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: versionKeys.list(workspaceId, documentId) }),
  })
}

/**
 * Permanently deletes a version. Its cached content is dropped (it no longer exists) and the
 * list reloads.
 */
export function useDeleteVersion(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (versionNumber: number) => versionsApi.remove(documentId, versionNumber),
    onSuccess: (_deleted, versionNumber) => {
      queryClient.removeQueries({
        queryKey: versionKeys.detail(workspaceId, documentId, versionNumber),
        exact: true,
      })
      void queryClient.invalidateQueries({ queryKey: versionKeys.list(workspaceId, documentId) })
    },
  })
}

/**
 * Makes an older version the current content. The server reloads everyone's live editor with
 * it (ours included), so only the lists need refreshing here.
 */
export function useRestoreVersion(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (versionNumber: number) => versionsApi.restore(documentId, versionNumber),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: versionKeys.list(workspaceId, documentId) })
      // "Updated …" on the page.
      void queryClient.invalidateQueries({
        queryKey: documentKeys.document(workspaceId, documentId),
        exact: true,
      })
    },
  })
}

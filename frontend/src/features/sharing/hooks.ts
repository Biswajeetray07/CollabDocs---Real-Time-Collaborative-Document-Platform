import { useMutation, useQueryClient } from '@tanstack/react-query'
import { sharingApi } from './api'
import { sharingKeys } from './queries'
import type { DocumentRole } from './types'

/*
 * Changing someone's access: the member list is reloaded afterwards (the server works out
 * everyone's resulting permission), and on failure too, since most failures mean someone else
 * changed it first. The person concerned is told by a notification, and an editor they have
 * open switches between editing and read-only by itself.
 */

interface ChangeAccess {
  userId: string
  /** null: back to their workspace role. */
  role: DocumentRole | null
}

export function useChangeDocumentAccess(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ userId, role }: ChangeAccess) =>
      role === null
        ? sharingApi.remove(workspaceId, documentId, userId)
        : sharingApi.set(workspaceId, documentId, userId, role),
    onSettled: () =>
      queryClient.invalidateQueries({ queryKey: sharingKeys.members(workspaceId, documentId) }),
  })
}

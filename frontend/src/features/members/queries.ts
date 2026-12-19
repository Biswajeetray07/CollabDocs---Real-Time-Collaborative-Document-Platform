import { queryOptions, useQuery } from '@tanstack/react-query'
import { workspaceKeys } from '@/features/workspaces/queries'
import { invitationsApi, membersApi } from './api'

/**
 * Members and sent invitations live under the workspace's key, so leaving or deleting the
 * workspace forgets them too. Received invitations belong to the user, not a workspace.
 */
export const memberKeys = {
  members: (workspaceId: string) => [...workspaceKeys.detail(workspaceId), 'members'] as const,
  sentInvitations: (workspaceId: string) =>
    [...workspaceKeys.detail(workspaceId), 'invitations'] as const,
  receivedInvitations: () => ['invitations', 'received'] as const,
}

export const membersQueryOptions = (workspaceId: string) =>
  queryOptions({
    queryKey: memberKeys.members(workspaceId),
    queryFn: ({ signal }) => membersApi.list(workspaceId, signal),
  })

export function useMembers(workspaceId: string) {
  return useQuery(membersQueryOptions(workspaceId))
}

/** Pending invitations of a workspace (owner or admin only: pass enabled = false otherwise). */
export function useSentInvitations(workspaceId: string, enabled: boolean) {
  return useQuery({
    queryKey: memberKeys.sentInvitations(workspaceId),
    queryFn: ({ signal }) => invitationsApi.listForWorkspace(workspaceId, 'PENDING', signal),
    enabled,
  })
}

export function useReceivedInvitations(enabled = true) {
  return useQuery({
    queryKey: memberKeys.receivedInvitations(),
    queryFn: ({ signal }) => invitationsApi.listReceived(signal),
    enabled,
  })
}

import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { workspaceKeys, workspaceMutationKeys } from '@/features/workspaces/queries'
import type { Workspace, WorkspaceRole } from '@/features/workspaces/types'
import { roleLabels } from '@/features/workspaces/permissions'
import { invitationsApi, membersApi } from './api'
import { memberKeys } from './queries'
import type { InvitableRole, WorkspaceInvitation, WorkspaceMember } from './types'

/*
 * Each write updates or refetches what this tab shows at once; other members' screens follow
 * through the live connection (workspace:changed). On failure the list is refetched too: most
 * failures here mean someone else changed it first.
 */

function refreshWorkspace(queryClient: QueryClient, workspaceId: string) {
  // The workspace itself (your role, member count) and its member list.
  void queryClient.invalidateQueries({ queryKey: workspaceKeys.detail(workspaceId), exact: true })
  void queryClient.invalidateQueries({ queryKey: memberKeys.members(workspaceId) })
}

export function useChangeMemberRole(workspaceId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: ({ member, role }: { member: WorkspaceMember; role: WorkspaceRole }) =>
      membersApi.changeRole(workspaceId, member.userId, role),
    onSuccess: (updated) => {
      queryClient.setQueryData<WorkspaceMember[]>(memberKeys.members(workspaceId), (list) =>
        list?.map((item) => (item.userId === updated.userId ? updated : item)),
      )
      toast.success(`${updated.name ?? updated.email} is now ${article(updated.role)}`)
    },
    onError: (error) => {
      refreshWorkspace(queryClient, workspaceId)
      toast.error("Couldn't change the role", describeError(error))
    },
  })
}

export function useRemoveMember(workspaceId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: (member: WorkspaceMember) => membersApi.remove(workspaceId, member.userId),
    onSuccess: (_result, member) => {
      queryClient.setQueryData<WorkspaceMember[]>(memberKeys.members(workspaceId), (list) =>
        list?.filter((item) => item.userId !== member.userId),
      )
      refreshWorkspace(queryClient, workspaceId)
      toast.success(`${member.name ?? member.email} was removed`)
    },
    onError: () => refreshWorkspace(queryClient, workspaceId),
  })
}

/** You become an admin; your role, the member list and the workspace list all change. */
export function useTransferOwnership(workspaceId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: (member: WorkspaceMember) =>
      membersApi.transferOwnership(workspaceId, member.userId),
    onSuccess: (newOwner) => {
      refreshWorkspace(queryClient, workspaceId)
      void queryClient.invalidateQueries({ queryKey: workspaceKeys.list() })
      toast.success(`${newOwner.name ?? newOwner.email} is now the owner`, 'You are now an admin.')
    },
    onError: () => refreshWorkspace(queryClient, workspaceId),
  })
}

/** After leaving, the caller navigates away; the workspace's cached data is dropped. */
export function useLeaveWorkspace(workspaceId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationKey: workspaceMutationKeys.exit(workspaceId),
    mutationFn: () => membersApi.leave(workspaceId),
    onSuccess: () => {
      queryClient.setQueryData<Workspace[]>(workspaceKeys.list(), (list) =>
        list?.filter((item) => item.id !== workspaceId),
      )
      queryClient.removeQueries({ queryKey: workspaceKeys.detail(workspaceId) })
      toast.success('You left the workspace')
    },
  })
}

export function useInviteMember(workspaceId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: (input: { email: string; role: InvitableRole }) =>
      invitationsApi.create(workspaceId, input),
    onSuccess: (invitation) => {
      queryClient.setQueryData<WorkspaceInvitation[]>(
        memberKeys.sentInvitations(workspaceId),
        (list) => list && [invitation, ...list],
      )
      toast.success('Invitation sent', `We emailed ${invitation.invitee.email}.`)
    },
  })
}

export function useCancelInvitation(workspaceId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: (invitation: WorkspaceInvitation) => invitationsApi.cancel(invitation.id),
    onSuccess: (cancelled) => {
      queryClient.setQueryData<WorkspaceInvitation[]>(
        memberKeys.sentInvitations(workspaceId),
        (list) => list?.filter((item) => item.id !== cancelled.id),
      )
      toast.success('Invitation cancelled', cancelled.invitee.email)
    },
    onError: (error) => {
      void queryClient.invalidateQueries({ queryKey: memberKeys.sentInvitations(workspaceId) })
      toast.error("Couldn't cancel the invitation", describeError(error))
    },
  })
}

/**
 * Accept or decline an invitation addressed to you. Accepting adds the workspace to your list
 * (the response only carries the invitation, so the list is refetched).
 */
export function useRespondToInvitation() {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: ({ invitation, accept }: { invitation: WorkspaceInvitation; accept: boolean }) =>
      invitationsApi.respond(invitation.id, accept ? 'ACCEPTED' : 'DECLINED'),
    onSuccess: async (updated) => {
      queryClient.setQueryData<WorkspaceInvitation[]>(memberKeys.receivedInvitations(), (list) =>
        list?.map((item) => (item.id === updated.id ? updated : item)),
      )
      if (updated.status === 'ACCEPTED') {
        // Wait, so the workspace is in the list before its page opens.
        await queryClient.invalidateQueries({ queryKey: workspaceKeys.list() })
        toast.success(`You joined ${updated.workspaceName}`)
      } else {
        toast.success('Invitation declined')
      }
    },
    onError: () => {
      void queryClient.invalidateQueries({ queryKey: memberKeys.receivedInvitations() })
    },
  })
}

/** "an Admin", "a Viewer" */
function article(role: WorkspaceRole): string {
  const label = roleLabels[role]
  return `${/^[AEIOU]/.test(label) ? 'an' : 'a'} ${label.toLowerCase()}`
}

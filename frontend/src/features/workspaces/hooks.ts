import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useToast } from '@/components/ui/toast-context'
import { workspacesApi, type WorkspaceNameInput } from './api'
import { workspaceKeys, workspaceMutationKeys } from './queries'
import type { Workspace, WorkspaceDetail } from './types'

/*
 * Writes update the cache directly from the server's answer, so the list, the switcher and the
 * open page change at once without waiting for a refetch.
 */

function updateList(queryClient: QueryClient, update: (list: Workspace[]) => Workspace[]) {
  queryClient.setQueryData<Workspace[]>(workspaceKeys.list(), (list) => list && update(list))
}

export function useCreateWorkspace() {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: workspacesApi.create,
    onSuccess: (workspace) => {
      // Newest membership first, as the server orders the list.
      updateList(queryClient, (list) => [workspace, ...list.filter((w) => w.id !== workspace.id)])
      queryClient.setQueryData<WorkspaceDetail>(workspaceKeys.detail(workspace.id), {
        ...workspace,
        membersCount: 1,
      })
      toast.success('Workspace created', workspace.name)
    },
  })
}

export function useRenameWorkspace(workspaceId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationFn: (input: WorkspaceNameInput) => workspacesApi.rename(workspaceId, input),
    onSuccess: (workspace) => {
      updateList(queryClient, (list) =>
        list.map((item) => (item.id === workspace.id ? { ...item, ...workspace } : item)),
      )
      queryClient.setQueryData<WorkspaceDetail>(
        workspaceKeys.detail(workspace.id),
        (detail) => detail && { ...detail, ...workspace },
      )
      toast.success('Workspace renamed')
    },
  })
}

/**
 * After deleting, the caller navigates away; everything cached for the workspace (and, in later
 * modules, its documents and members) is dropped under its detail key.
 */
export function useDeleteWorkspace(workspaceId: string) {
  const queryClient = useQueryClient()
  const toast = useToast()
  return useMutation({
    mutationKey: workspaceMutationKeys.exit(workspaceId),
    mutationFn: () => workspacesApi.remove(workspaceId),
    onSuccess: () => {
      updateList(queryClient, (list) => list.filter((item) => item.id !== workspaceId))
      queryClient.removeQueries({ queryKey: workspaceKeys.detail(workspaceId) })
      toast.success('Workspace deleted')
    },
  })
}

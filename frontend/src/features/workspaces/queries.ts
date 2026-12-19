import { queryOptions, useQuery } from '@tanstack/react-query'
import { useMatch, useParams } from 'react-router'
import { workspacesApi } from './api'

/**
 * Query keys for workspaces; the only place they are spelled out. Everything that belongs to
 * one workspace (documents, members, ... in later modules) lives under its detail key, so
 * removing that key forgets the whole workspace at once.
 */
export const workspaceKeys = {
  all: ['workspaces'] as const,
  list: () => [...workspaceKeys.all, 'list'] as const,
  detail: (workspaceId: string) => [...workspaceKeys.all, 'detail', workspaceId] as const,
}

/**
 * Leaving or deleting a workspace from this tab. The live connection checks it, so the server's
 * "you lost access" event does not announce what this tab is already handling.
 */
export const workspaceMutationKeys = {
  exit: (workspaceId: string) => ['workspace-exit', workspaceId] as const,
}

export const workspacesQueryOptions = () =>
  queryOptions({
    queryKey: workspaceKeys.list(),
    queryFn: ({ signal }) => workspacesApi.list(signal),
  })

export const workspaceQueryOptions = (workspaceId: string) =>
  queryOptions({
    queryKey: workspaceKeys.detail(workspaceId),
    queryFn: ({ signal }) => workspacesApi.get(workspaceId, signal),
  })

export function useWorkspaces() {
  return useQuery(workspacesQueryOptions())
}

export function useWorkspace(workspaceId: string) {
  return useQuery(workspaceQueryOptions(workspaceId))
}

/** The :workspaceId of the current route, for components rendered inside /w/:workspaceId. */
export function useWorkspaceIdParam(): string | null {
  return useParams().workspaceId ?? null
}

/**
 * The workspace id in the current URL, for components outside the workspace routes (the
 * sidebar is rendered by the app shell, above them, so it reads the URL itself).
 */
export function useWorkspaceIdInUrl(): string | null {
  return useMatch('/w/:workspaceId/*')?.params.workspaceId ?? null
}

/**
 * The workspace of the current /w/:workspaceId page. Only for components inside the workspace
 * layout, which renders its pages only once the workspace has loaded.
 */
export function useCurrentWorkspace() {
  const workspaceId = useWorkspaceIdParam()
  if (!workspaceId) throw new Error('useCurrentWorkspace() must be used inside /w/:workspaceId')
  const { data } = useWorkspace(workspaceId)
  if (!data) throw new Error('useCurrentWorkspace() used before the workspace loaded')
  return data
}

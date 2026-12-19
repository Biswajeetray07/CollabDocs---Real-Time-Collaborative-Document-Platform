import { infiniteQueryOptions, queryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { documentKeys } from '@/features/documents/queries'
import { sharingApi } from './api'

/**
 * Access lives under the document's key: deleting the document, leaving the workspace or a
 * live "tree changed" signal also clears or refreshes it.
 */
export const sharingKeys = {
  access: (workspaceId: string, documentId: string) =>
    [...documentKeys.document(workspaceId, documentId), 'access'] as const,
  mine: (workspaceId: string, documentId: string) =>
    [...sharingKeys.access(workspaceId, documentId), 'me'] as const,
  members: (workspaceId: string, documentId: string) =>
    [...sharingKeys.access(workspaceId, documentId), 'members'] as const,
  sharedWithMe: () => ['documents', 'shared-with-me'] as const,
}

const SHARED_PAGE_SIZE = 8

export const myAccessQueryOptions = (workspaceId: string, documentId: string) =>
  queryOptions({
    queryKey: sharingKeys.mine(workspaceId, documentId),
    queryFn: ({ signal }) => sharingApi.mine(workspaceId, documentId, signal),
  })

/** Your permission on the document: which actions to offer. */
export function useMyDocumentAccess(workspaceId: string, documentId: string) {
  return useQuery(myAccessQueryOptions(workspaceId, documentId))
}

/** Everyone's access, for the share dialog (load only for people who may share). */
export function useMembersAccess(workspaceId: string, documentId: string, enabled: boolean) {
  return useQuery({
    queryKey: sharingKeys.members(workspaceId, documentId),
    queryFn: ({ signal }) => sharingApi.members(workspaceId, documentId, signal),
    enabled,
    // The dialog shows what the server says right now, not a copy from earlier.
    staleTime: 0,
  })
}

export const sharedWithMeQueryOptions = () =>
  infiniteQueryOptions({
    queryKey: sharingKeys.sharedWithMe(),
    queryFn: ({ pageParam, signal }) => sharingApi.sharedWithMe(pageParam, SHARED_PAGE_SIZE, signal),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page < last.totalPages ? last.page + 1 : undefined),
  })

export function useSharedWithMe() {
  return useInfiniteQuery(sharedWithMeQueryOptions())
}

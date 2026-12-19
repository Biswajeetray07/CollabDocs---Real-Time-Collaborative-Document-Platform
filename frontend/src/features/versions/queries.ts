import { infiniteQueryOptions, queryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { documentKeys } from '@/features/documents/queries'
import { versionsApi } from './api'
import { VERSIONS_PAGE_SIZE } from './types'

/** The segment that marks version queries (the live "tree changed" reload skips them). */
export const VERSIONS_KEY = 'versions'

/** Under the document's key: deleting the document or leaving the workspace clears them too. */
export const versionKeys = {
  all: (workspaceId: string, documentId: string) =>
    [...documentKeys.document(workspaceId, documentId), VERSIONS_KEY] as const,
  list: (workspaceId: string, documentId: string) =>
    [...versionKeys.all(workspaceId, documentId), 'list'] as const,
  detail: (workspaceId: string, documentId: string, versionNumber: number) =>
    [...versionKeys.all(workspaceId, documentId), 'detail', versionNumber] as const,
}

/*
 * The server announces no new versions, so the list loads each time the panel opens (and after
 * your own save or restore). A version never changes once written: its content is kept.
 */

export const versionListQueryOptions = (workspaceId: string, documentId: string) =>
  infiniteQueryOptions({
    queryKey: versionKeys.list(workspaceId, documentId),
    queryFn: ({ pageParam, signal }) => versionsApi.list(documentId, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.length < VERSIONS_PAGE_SIZE ? undefined : pages.length * VERSIONS_PAGE_SIZE,
    refetchOnWindowFocus: false,
  })

export function useVersionList(workspaceId: string, documentId: string) {
  return useInfiniteQuery(versionListQueryOptions(workspaceId, documentId))
}

export const versionQueryOptions = (
  workspaceId: string,
  documentId: string,
  versionNumber: number,
) =>
  queryOptions({
    queryKey: versionKeys.detail(workspaceId, documentId, versionNumber),
    queryFn: ({ signal }) => versionsApi.get(documentId, versionNumber, signal),
    staleTime: Infinity,
  })

export function useVersion(workspaceId: string, documentId: string, versionNumber: number) {
  return useQuery(versionQueryOptions(workspaceId, documentId, versionNumber))
}

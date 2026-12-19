import {
  infiniteQueryOptions,
  queryOptions,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query'
import { documentKeys } from '@/features/documents/queries'
import { commentsApi } from './api'

/** The segment that marks comment queries (the live "tree changed" reload skips them). */
export const COMMENTS_KEY = 'comments'

/** Under the document's key: deleting the document or leaving the workspace clears them too. */
export const commentKeys = {
  all: (workspaceId: string, documentId: string) =>
    [...documentKeys.document(workspaceId, documentId), COMMENTS_KEY] as const,
  open: (workspaceId: string, documentId: string) =>
    [...commentKeys.all(workspaceId, documentId), 'open'] as const,
  resolved: (workspaceId: string, documentId: string) =>
    [...commentKeys.all(workspaceId, documentId), 'resolved'] as const,
}

/*
 * Live events keep these current while the document is open (useLiveComments), and the
 * editor reloads them after a reconnect, so focusing the window needs no extra request.
 */

export const openThreadsQueryOptions = (workspaceId: string, documentId: string) =>
  queryOptions({
    queryKey: commentKeys.open(workspaceId, documentId),
    queryFn: ({ signal }) => commentsApi.openThreads(documentId, signal),
    refetchOnWindowFocus: false,
  })

export function useOpenThreads(workspaceId: string, documentId: string) {
  return useQuery(openThreadsQueryOptions(workspaceId, documentId))
}

export const resolvedThreadsQueryOptions = (workspaceId: string, documentId: string) =>
  infiniteQueryOptions({
    queryKey: commentKeys.resolved(workspaceId, documentId),
    queryFn: ({ pageParam, signal }) => commentsApi.resolvedThreads(documentId, pageParam, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : null),
    refetchOnWindowFocus: false,
  })

/** Loaded only while the "Resolved" tab is shown. */
export function useResolvedThreads(workspaceId: string, documentId: string, enabled: boolean) {
  return useInfiniteQuery({ ...resolvedThreadsQueryOptions(workspaceId, documentId), enabled })
}

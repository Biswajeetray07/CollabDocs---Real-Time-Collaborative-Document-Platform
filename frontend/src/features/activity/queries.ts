import { infiniteQueryOptions, queryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { workspaceKeys } from '@/features/workspaces/queries'
import { activityApi } from './api'
import { ACTIVITY_PAGE_SIZE, ACTIVITY_PREVIEW_SIZE } from './types'

/**
 * Under the workspace's key, so leaving or deleting it forgets the feed too. The live
 * connection's `activity` signal marks everything under `all` stale (realtime/workspace-events).
 */
export const activityKeys = {
  all: (workspaceId: string) => [...workspaceKeys.detail(workspaceId), 'activity'] as const,
  preview: (workspaceId: string) => [...activityKeys.all(workspaceId), 'preview'] as const,
  feed: (workspaceId: string) => [...activityKeys.all(workspaceId), 'feed'] as const,
}

/** The latest few events, for the overview card. */
export const activityPreviewQueryOptions = (workspaceId: string) =>
  queryOptions({
    queryKey: activityKeys.preview(workspaceId),
    queryFn: ({ signal }) => activityApi.list(workspaceId, ACTIVITY_PREVIEW_SIZE, undefined, signal),
  })

export function useActivityPreview(workspaceId: string) {
  return useQuery(activityPreviewQueryOptions(workspaceId))
}

/** The whole feed, a page at a time ("Show older"). */
export const activityFeedQueryOptions = (workspaceId: string) =>
  infiniteQueryOptions({
    queryKey: activityKeys.feed(workspaceId),
    queryFn: ({ pageParam, signal }) =>
      activityApi.list(workspaceId, ACTIVITY_PAGE_SIZE, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? (last.nextCursor ?? undefined) : undefined),
  })

export function useActivityFeed(workspaceId: string) {
  return useInfiniteQuery(activityFeedQueryOptions(workspaceId))
}

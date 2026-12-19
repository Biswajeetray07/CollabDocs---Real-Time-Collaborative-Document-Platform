import { infiniteQueryOptions, queryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { notificationsApi } from './api'
import type { NotificationFilter } from './types'

/** Your own notifications: not tied to a workspace, so leaving one does not clear them. */
export const notificationKeys = {
  all: ['notifications'] as const,
  lists: () => [...notificationKeys.all, 'list'] as const,
  list: (filter: NotificationFilter) => [...notificationKeys.lists(), filter] as const,
  unreadCount: () => [...notificationKeys.all, 'unread-count'] as const,
}

/*
 * New notifications arrive over the live connection and are added to these caches directly
 * (see cache.ts); the count also reloads when the window regains focus, and everything reloads
 * after a gap in the connection.
 */

export const notificationListQueryOptions = (filter: NotificationFilter) =>
  infiniteQueryOptions({
    queryKey: notificationKeys.list(filter),
    queryFn: ({ pageParam, signal }) => notificationsApi.list(filter, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? (last.nextCursor ?? undefined) : undefined),
  })

/** Loaded only while the inbox is open. */
export function useNotificationList(filter: NotificationFilter, enabled: boolean) {
  return useInfiniteQuery({ ...notificationListQueryOptions(filter), enabled })
}

export const unreadCountQueryOptions = () =>
  queryOptions({
    queryKey: notificationKeys.unreadCount(),
    queryFn: async ({ signal }) => (await notificationsApi.unreadCount(signal)).unreadCount,
  })

/** The number on the bell. */
export function useUnreadNotificationCount() {
  return useQuery(unreadCountQueryOptions())
}

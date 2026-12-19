import { infiniteQueryOptions, queryOptions, useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { workspaceKeys } from '@/features/workspaces/queries'
import { chatApi } from './api'

/**
 * Under the workspace's key: leaving it forgets the chat too, and a reconnect (which reloads
 * every workspace query) brings back anything missed.
 */
export const chatKeys = {
  all: (workspaceId: string) => [...workspaceKeys.detail(workspaceId), 'chat'] as const,
  messages: (workspaceId: string) => [...chatKeys.all(workspaceId), 'messages'] as const,
  unread: (workspaceId: string) => [...chatKeys.all(workspaceId), 'unread'] as const,
}

/*
 * New and deleted messages arrive over the live connection and are written into the cache
 * (cache.ts), so the list never needs reloading while connected.
 */

export const chatMessagesQueryOptions = (workspaceId: string) =>
  infiniteQueryOptions({
    queryKey: chatKeys.messages(workspaceId),
    queryFn: ({ pageParam, signal }) => chatApi.messages(workspaceId, pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.hasMore ? (last.nextCursor ?? undefined) : undefined),
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  })

/** Loaded while the chat is open; older pages on request. */
export function useChatMessages(workspaceId: string) {
  return useInfiniteQuery(chatMessagesQueryOptions(workspaceId))
}

export const chatUnreadQueryOptions = (workspaceId: string) =>
  queryOptions({
    queryKey: chatKeys.unread(workspaceId),
    queryFn: async ({ signal }) => (await chatApi.unread(workspaceId, signal)).unreadCount,
  })

/** The number beside "Chat" in the navigation. */
export function useChatUnread(workspaceId: string | null) {
  return useQuery({ ...chatUnreadQueryOptions(workspaceId ?? ''), enabled: workspaceId !== null })
}

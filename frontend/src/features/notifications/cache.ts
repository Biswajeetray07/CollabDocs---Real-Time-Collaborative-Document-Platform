import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { notificationKeys } from './queries'
import { NOTIFICATION_FILTERS, type AppNotification, type NotificationPage } from './types'

/*
 * Changes applied straight to the cached lists and count, so the bell and the inbox update
 * without asking the server again. Lists not loaded yet are left alone: they load fresh.
 */

type Pages = InfiniteData<NotificationPage, string | undefined>

function updateItems(
  queryClient: QueryClient,
  update: (item: AppNotification) => AppNotification,
) {
  for (const filter of NOTIFICATION_FILTERS) {
    queryClient.setQueryData<Pages>(notificationKeys.list(filter), (data) =>
      data && {
        ...data,
        pages: data.pages.map((page) => ({ ...page, items: page.items.map(update) })),
      },
    )
  }
}

function findCached(queryClient: QueryClient, id: string): AppNotification | undefined {
  for (const filter of NOTIFICATION_FILTERS) {
    const pages = queryClient.getQueryData<Pages>(notificationKeys.list(filter))?.pages ?? []
    for (const page of pages) {
      const found = page.items.find((item) => item.id === id)
      if (found) return found
    }
  }
  return undefined
}

/** A new notification (unread): first in both lists, one more on the bell. */
export function addNotification(queryClient: QueryClient, notification: AppNotification) {
  // Already there (a reload fetched it first): counted already.
  if (findCached(queryClient, notification.id)) return

  for (const filter of NOTIFICATION_FILTERS) {
    queryClient.setQueryData<Pages>(notificationKeys.list(filter), (data) => {
      if (!data || data.pages.length === 0) return data
      const [first, ...rest] = data.pages
      return { ...data, pages: [{ ...first, items: [notification, ...first.items] }, ...rest] }
    })
  }
  queryClient.setQueryData<number>(notificationKeys.unreadCount(), (count) =>
    count === undefined ? count : count + 1,
  )
}

/**
 * Marks one as read. It stays in the "Unread" list until that list next loads, so nothing
 * jumps away under the pointer.
 */
export function markReadInCache(queryClient: QueryClient, id: string, readAt: string) {
  if (findCached(queryClient, id)?.readAt !== null) return
  updateItems(queryClient, (item) =>
    item.id === id && item.readAt === null ? { ...item, readAt } : item,
  )
  queryClient.setQueryData<number>(notificationKeys.unreadCount(), (count) =>
    count === undefined ? count : Math.max(0, count - 1),
  )
}

export function markAllReadInCache(queryClient: QueryClient, readAt: string) {
  updateItems(queryClient, (item) => (item.readAt === null ? { ...item, readAt } : item))
  queryClient.setQueryData<number>(notificationKeys.unreadCount(), 0)
}

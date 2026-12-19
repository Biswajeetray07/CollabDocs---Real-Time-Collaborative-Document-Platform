import { api } from '@/lib/api/client'
import {
  NOTIFICATIONS_PAGE_SIZE,
  type AppNotification,
  type NotificationFilter,
  type NotificationPage,
} from './types'

const PATH = '/notifications'

export const notificationsApi = {
  /** One page, newest first; `cursor` comes from the previous page. */
  list: (filter: NotificationFilter, cursor: string | undefined, signal?: AbortSignal) =>
    api.get<NotificationPage>(PATH, {
      query: {
        limit: NOTIFICATIONS_PAGE_SIZE,
        cursor,
        unreadOnly: filter === 'unread' ? 'true' : undefined,
      },
      signal,
    }),

  unreadCount: (signal?: AbortSignal) =>
    api.get<{ unreadCount: number }>(`${PATH}/unread-count`, { signal }),

  /** Already read: returned unchanged. */
  markRead: (id: string) =>
    api.patch<AppNotification>(`${PATH}/${encodeURIComponent(id)}/read`),

  markAllRead: () => api.patch<{ updatedCount: number }>(`${PATH}/read-all`),
}

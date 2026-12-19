import { useMutation, useQueryClient } from '@tanstack/react-query'
import { notificationsApi } from './api'
import { markAllReadInCache, markReadInCache } from './cache'
import { notificationKeys } from './queries'

/*
 * Both show the change at once; if the server refuses, everything reloads to show what is
 * really stored.
 */

export function useMarkNotificationRead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => notificationsApi.markRead(id),
    onMutate: (id) => markReadInCache(queryClient, id, new Date().toISOString()),
    onError: () => queryClient.invalidateQueries({ queryKey: notificationKeys.all }),
  })
}

export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => notificationsApi.markAllRead(),
    onMutate: () => markAllReadInCache(queryClient, new Date().toISOString()),
    onError: () => queryClient.invalidateQueries({ queryKey: notificationKeys.all }),
    // The "Unread" list is empty now.
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: notificationKeys.list('unread') }),
  })
}

import { useQuery } from '@tanstack/react-query'
import { workspaceKeys } from '@/features/workspaces/queries'
import { savedChatsApi } from './api'

export const savedChatsKey = (workspaceId: string) =>
  [...workspaceKeys.detail(workspaceId), 'assistant-chats'] as const

/** Your chats in this workspace, for the history. Loaded anew each time it is opened. */
export function useSavedChats(workspaceId: string) {
  return useQuery({
    queryKey: savedChatsKey(workspaceId),
    queryFn: ({ signal }) => savedChatsApi.list(workspaceId, signal),
    staleTime: 0,
  })
}

import { useMutation, useQueryClient } from '@tanstack/react-query'
import { chatApi } from './api'
import { upsertMessage } from './cache'
import { chatKeys } from './queries'
import type { SendMessageInput } from './types'

/** Sends a message; it is added to the chat as soon as the server has it. */
export function useSendMessage(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: SendMessageInput) => chatApi.send(workspaceId, input),
    onSuccess: (message) => upsertMessage(queryClient, workspaceId, message),
  })
}

export function useDeleteMessage(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (messageId: string) => chatApi.remove(workspaceId, messageId),
    onSuccess: (message) => upsertMessage(queryClient, workspaceId, message),
  })
}

/**
 * Marks the chat read up to a message. The badge clears at once; if the server refuses, the
 * real count is fetched again.
 */
export function useMarkChatRead(workspaceId: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (messageId: string) => chatApi.markRead(workspaceId, messageId),
    onMutate: () => queryClient.setQueryData<number>(chatKeys.unread(workspaceId), 0),
    onError: () => queryClient.invalidateQueries({ queryKey: chatKeys.unread(workspaceId) }),
  })
}

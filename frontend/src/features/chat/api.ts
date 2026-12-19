import { api } from '@/lib/api/client'
import { CHAT_PAGE_SIZE, type ChatMessage, type ChatMessagePage, type SendMessageInput } from './types'

const chatPath = (workspaceId: string) => `/workspaces/${encodeURIComponent(workspaceId)}/chat`

export const chatApi = {
  /** One page, newest first; `cursor` comes from the previous page. */
  messages: (workspaceId: string, cursor: string | undefined, signal?: AbortSignal) =>
    api.get<ChatMessagePage>(`${chatPath(workspaceId)}/messages`, {
      query: { limit: CHAT_PAGE_SIZE, cursor },
      signal,
    }),

  /** Workspace members only. Replying to your own message is refused (400). */
  send: (workspaceId: string, input: SendMessageInput) =>
    api.post<ChatMessage>(`${chatPath(workspaceId)}/messages`, input),

  /** Your own messages; owners and admins may delete anyone's. Returns it masked. */
  remove: (workspaceId: string, messageId: string) =>
    api.delete<ChatMessage>(`${chatPath(workspaceId)}/messages/${encodeURIComponent(messageId)}`),

  /** Read up to this message (never moves back; a deleted message is refused). */
  markRead: (workspaceId: string, messageId: string) =>
    api.put<unknown>(`${chatPath(workspaceId)}/read`, { messageId }),

  /** Messages from others since you last read. */
  unread: (workspaceId: string, signal?: AbortSignal) =>
    api.get<{ chatId: string; unreadCount: number; hasUnread: boolean }>(
      `${chatPath(workspaceId)}/unread`,
      { signal },
    ),
}

import type { InfiniteData, QueryClient } from '@tanstack/react-query'
import { chatKeys } from './queries'
import type { ChatMessage, ChatMessagePage } from './types'

type Pages = InfiniteData<ChatMessagePage, string | undefined>

/** Newer first, as the server orders them (time, then id). */
function isNewer(a: ChatMessage, b: ChatMessage): boolean {
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt
  return a.id > b.id
}

/**
 * Adds a message, or replaces the copy already there. The sender's own message comes twice (in
 * the answer to sending it and in the live event, in either order) and a deletion comes from
 * both sides too, so everything is matched by id. Returns whether it was new here. A chat not
 * loaded yet is left alone (it loads fresh when opened), and any message is new to it.
 */
export function upsertMessage(
  queryClient: QueryClient,
  workspaceId: string,
  message: ChatMessage,
): boolean {
  let replaced = false
  queryClient.setQueryData<Pages>(chatKeys.messages(workspaceId), (data) => {
    if (!data || data.pages.length === 0) return data

    replaced = data.pages.some((page) => page.messages.some((m) => m.id === message.id))
    if (replaced) {
      return {
        ...data,
        pages: data.pages.map((page) => ({
          ...page,
          messages: page.messages.map((m) => (m.id === message.id ? message : m)),
        })),
      }
    }

    const [first, ...rest] = data.pages
    const index = first.messages.findIndex((m) => isNewer(message, m))
    const messages =
      index === -1
        ? [...first.messages, message]
        : [...first.messages.slice(0, index), message, ...first.messages.slice(index)]
    return { ...data, pages: [{ ...first, messages }, ...rest] }
  })
  return !replaced
}

export function bumpUnread(queryClient: QueryClient, workspaceId: string) {
  queryClient.setQueryData<number>(chatKeys.unread(workspaceId), (count) =>
    count === undefined ? count : count + 1,
  )
}

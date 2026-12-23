import { ApiError } from '@/lib/api/api-error'
import { api } from '@/lib/api/client'
import { refreshAccessToken } from '@/lib/api/refresh'
import { getAccessToken, notifySessionExpired } from '@/lib/api/token-store'
import type {
  AssistantEvent,
  AssistantRequest,
  Rating,
  SavedChat,
  SavedChatItem,
} from './types'

const chatsPath = (workspaceId: string) => `/workspaces/${workspaceId}/assistant/chats`

/** Your own saved chats; nobody else can read them. */
export const savedChatsApi = {
  /** The latest 100, newest first. */
  list: (workspaceId: string, signal?: AbortSignal) =>
    api.get<SavedChatItem[]>(chatsPath(workspaceId), { signal }),
  get: (workspaceId: string, id: string) =>
    api.get<SavedChat>(`${chatsPath(workspaceId)}/${id}`),
  /** `revision` is the one this save is based on; 0 for a chat never saved. */
  save: (workspaceId: string, { id, ...chat }: SavedChat) =>
    api.put<{ revision: number }>(`${chatsPath(workspaceId)}/${id}`, chat),
  remove: (workspaceId: string, id: string) =>
    api.delete<void>(`${chatsPath(workspaceId)}/${id}`),
}

/**
 * Sends a request to the assistant and calls `onEvent` for each event as it streams in.
 * Uses fetch (not EventSource, which cannot send the login token) and renews the token once on
 * a 401, like the API client. Rejects with an ApiError when the request is refused, and with
 * the AbortError when `signal` stops it.
 */
export async function streamAssistant(
  workspaceId: string,
  body: AssistantRequest,
  onEvent: (event: AssistantEvent) => void,
  signal: AbortSignal,
): Promise<void> {
  const tokenUsed = getAccessToken()
  let response = await send(workspaceId, body, tokenUsed, signal)

  if (response.status === 401) {
    const current = getAccessToken()
    const fresh = current !== null && current !== tokenUsed ? current : await refreshAccessToken()
    if (fresh === null) {
      notifySessionExpired()
      throw new ApiError('Your session ended. Please log in again.', 401)
    }
    response = await send(workspaceId, body, fresh, signal)
  }

  if (!response.ok || !response.body) throw await toApiError(response)

  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
  let buffer = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += value
    // Events are separated by a blank line.
    let end = buffer.indexOf('\n\n')
    while (end !== -1) {
      const event = parseEvent(buffer.slice(0, end))
      if (event) onEvent(event)
      buffer = buffer.slice(end + 2)
      end = buffer.indexOf('\n\n')
    }
  }
}

/** Sends a 👍/👎 for an answer (logged by the backend with the answer's run id). */
export function sendFeedback(workspaceId: string, runId: string, rating: Rating): Promise<void> {
  return api.post<void>(`/workspaces/${workspaceId}/assistant/feedback`, { runId, rating })
}

async function send(
  workspaceId: string,
  body: AssistantRequest,
  token: string | null,
  signal: AbortSignal,
): Promise<Response> {
  try {
    return await fetch(`/api/workspaces/${workspaceId}/assistant/chat`, {
      method: 'POST',
      headers: {
        Accept: 'text/event-stream',
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
      credentials: 'include',
      signal,
    })
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error
    throw ApiError.network()
  }
}

function parseEvent(block: string): AssistantEvent | null {
  let name = ''
  let data = ''
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) name = line.slice(6).trim()
    else if (line.startsWith('data:')) data += line.slice(5).trim()
  }
  if (!name) return null
  try {
    return { type: name, ...(data ? JSON.parse(data) : {}) } as AssistantEvent
  } catch {
    return null
  }
}

async function toApiError(response: Response): Promise<ApiError> {
  let message = ''
  try {
    const body = (await response.json()) as { error?: { message?: unknown } }
    if (typeof body.error?.message === 'string') message = body.error.message
  } catch {
    // Not JSON (a proxy error page): the default message below.
  }
  const retryAfter = Number(response.headers.get('Retry-After'))
  return new ApiError(
    message ||
      (response.status === 429
        ? 'You have asked the assistant a lot just now. Please wait a moment.'
        : 'The assistant is unavailable right now. Please try again.'),
    response.status,
    [],
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
  )
}

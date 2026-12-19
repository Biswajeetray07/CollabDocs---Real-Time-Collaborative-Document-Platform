import { QueryClient } from '@tanstack/react-query'
import { onAuthBroadcast } from '@/features/auth/auth-channel'
import { authKeys } from '@/features/auth/session'
import { endSessionLocally, reloadSession } from '@/features/auth/session-actions'
import type { Session } from '@/features/auth/types'
import { isApiError } from '@/lib/api/api-error'
import { clearAccessToken, onSessionExpired } from '@/lib/api/token-store'

const MAX_RETRIES = 2
const MAX_RETRY_DELAY_MS = 8_000

/**
 * Retry only problems that can go away by themselves: no response at all, or a temporarily
 * unavailable server. Client errors (4xx) and server bugs (500) fail immediately.
 */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (failureCount >= MAX_RETRIES) return false
  if (!isApiError(error)) return false
  return error.isNetworkError || error.status === 502 || error.status === 503 || error.status === 504
}

function retryDelay(attempt: number, error: unknown): number {
  if (isApiError(error) && error.retryAfterSeconds !== null) {
    return Math.min(error.retryAfterSeconds * 1000, MAX_RETRY_DELAY_MS)
  }
  return Math.min(1000 * 2 ** attempt, MAX_RETRY_DELAY_MS)
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Data counts as fresh for 30s: moving between pages shows cached data instantly and
      // does not refetch it again within that window.
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      refetchOnWindowFocus: true,
      retry: shouldRetry,
      retryDelay,
    },
    mutations: {
      // Writes are never repeated automatically; the user decides whether to try again.
      retry: false,
    },
  },
})

/**
 * When the session can no longer be renewed, drop every cached response (it belongs to the
 * previous user) and mark the session expired; the route guards then show the login page,
 * which explains what happened.
 */
onSessionExpired(() => {
  // Already signed out on purpose (logout, password change): a late 401 from a request that
  // was still in flight must not replace that reason with "your session ended".
  const session = queryClient.getQueryData<Session>(authKeys.session())
  if (session?.status === 'anonymous' && session.reason) return
  endSessionLocally(queryClient, 'expired')
})

/**
 * Logins, logouts and profile edits in other tabs (they share the refresh cookie, so they share
 * the account).
 */
onAuthBroadcast((message) => {
  const session = queryClient.getQueryData<Session>(authKeys.session())

  if (message.type === 'profile-updated') {
    if (session?.status === 'authenticated' && session.user.id === message.userId) {
      reloadSession(queryClient).catch(() => {})
    }
    return
  }

  if (message.type === 'signed-out') {
    if (session?.status === 'authenticated') endSessionLocally(queryClient, 'signed-out')
    else clearAccessToken()
    return
  }

  // Signed in elsewhere: nothing to do if this tab already shows that account. Otherwise (signed
  // out here, or another account) start over from the new cookie.
  if (session?.status === 'authenticated' && session.user.id === message.userId) return
  if (session?.status === 'authenticated') endSessionLocally(queryClient, 'signed-out')
  else clearAccessToken()
  // A failure shows the guards' retry screen; nothing more to handle here.
  reloadSession(queryClient).catch(() => {})
})

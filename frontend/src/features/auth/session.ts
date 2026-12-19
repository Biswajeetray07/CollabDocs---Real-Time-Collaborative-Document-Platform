import { queryOptions, useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { isApiError } from '@/lib/api/api-error'
import { refreshAccessToken } from '@/lib/api/refresh'
import { getAccessToken } from '@/lib/api/token-store'
import { ANONYMOUS_SESSION, type CurrentUser, type Session } from './types'

/** Query keys for the auth feature; the only place they are spelled out. */
export const authKeys = {
  all: ['auth'] as const,
  session: () => [...authKeys.all, 'session'] as const,
}

/**
 * Restores the session on app start: the access token is only in memory, so after a reload it
 * is renewed from the refresh cookie, then the profile is loaded.
 * Temporary failures (server down, network) reject instead of resolving to "anonymous", so a
 * brief outage shows a retry screen rather than logging the user out.
 */
async function loadSession(): Promise<Session> {
  if (!getAccessToken()) {
    const token = await refreshAccessToken()
    if (token === null) return ANONYMOUS_SESSION
  }

  try {
    const user = await api.get<CurrentUser>('/users/me')
    return { status: 'authenticated', user }
  } catch (error) {
    if (isApiError(error) && error.status === 401) return ANONYMOUS_SESSION
    throw error
  }
}

export const sessionQueryOptions = () =>
  queryOptions({
    queryKey: authKeys.session(),
    queryFn: loadSession,
    // Changed explicitly by login, logout, profile edits and session expiry; never refetched
    // in the background (that would renew tokens for no reason).
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
  })

/** The current session: pending while restoring, then authenticated or anonymous. */
export function useSession() {
  return useQuery(sessionQueryOptions())
}

/**
 * The signed-in user, for components rendered inside protected routes (RequireAuth guarantees
 * the session is authenticated there).
 */
export function useCurrentUser(): CurrentUser {
  const { data } = useSession()
  if (data?.status !== 'authenticated') {
    throw new Error('useCurrentUser() must be used inside a protected route')
  }
  return data.user
}

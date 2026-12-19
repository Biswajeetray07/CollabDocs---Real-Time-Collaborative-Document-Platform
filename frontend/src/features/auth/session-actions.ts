import type { QueryClient } from '@tanstack/react-query'
import { clearAccessToken, setAccessToken } from '@/lib/api/token-store'
import { broadcastAuth } from './auth-channel'
import { authKeys, sessionQueryOptions } from './session'
import type { CurrentUser, Session, SignedOutReason } from './types'

/*
 * The only places the session changes. Pages call these through hooks; the query client calls
 * them for session expiry and messages from other tabs.
 */

/** Drops every cached response except the session itself: it belonged to the previous user. */
function removeAccountData(queryClient: QueryClient): void {
  queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== authKeys.all[0] })
}

/**
 * Starts the session from a login or verify response: stores the token, loads the full
 * profile, and tells the other tabs. Once the session is authenticated the guest-only route
 * guard moves the user on to the app.
 */
export async function startSession(queryClient: QueryClient, accessToken: string) {
  removeAccountData(queryClient)
  setAccessToken(accessToken)
  const session = await reloadSession(queryClient)
  if (session.status === 'authenticated') {
    broadcastAuth({ type: 'signed-in', userId: session.user.id })
  }
  return session
}

/** Loads the session again now, ignoring the cache (shares a load that is already running). */
export function reloadSession(queryClient: QueryClient): Promise<Session> {
  return queryClient.fetchQuery({ ...sessionQueryOptions(), staleTime: 0 })
}

/**
 * Forgets the session in this tab. The session is marked anonymous first, so the signed-in
 * pages unmount before their cached data is removed (removing it first could make them
 * refetch without a token).
 */
export function endSessionLocally(
  queryClient: QueryClient,
  reason: SignedOutReason,
  email?: string,
): void {
  clearAccessToken()
  queryClient.setQueryData<Session>(authKeys.session(), { status: 'anonymous', reason, email })
  removeAccountData(queryClient)
}

/** After the server ended the session (logout succeeded): this tab and the others. */
export function finishSignOut(queryClient: QueryClient): void {
  endSessionLocally(queryClient, 'signed-out')
  broadcastAuth({ type: 'signed-out' })
}

/**
 * After a password change: the server has ended every session, this one included. The login
 * page explains why and fills in the email.
 */
export function finishPasswordChange(queryClient: QueryClient, email: string): void {
  endSessionLocally(queryClient, 'password-changed', email)
  broadcastAuth({ type: 'signed-out' })
}

/** Shows an edited profile everywhere at once: this tab directly, other tabs reload it. */
export function updateCurrentUser(queryClient: QueryClient, user: CurrentUser): void {
  queryClient.setQueryData<Session>(authKeys.session(), { status: 'authenticated', user })
  broadcastAuth({ type: 'profile-updated', userId: user.id })
}

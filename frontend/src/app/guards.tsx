import { lazy, Suspense } from 'react'
import { Navigate, Outlet, useLocation } from 'react-router'
import { ServerUnavailable } from '@/components/layout/server-unavailable'
import { FullScreenSpinner } from '@/components/ui/spinner'
import { useSession } from '@/features/auth/session'
import { safeReturnPath, type ReturnToState } from './redirect'

/** Token renewal and the live connection; downloaded only once someone is signed in. */
const LiveSession = lazy(() => import('@/features/realtime/live-session'))
/** The public home page; downloaded only by visitors who are not signed in. */
const LandingPage = lazy(() => import('@/features/landing/landing-page'))

/**
 * Protected pages. A visitor without a session goes to /login and, after logging in, comes
 * back to the page they asked for. After a deliberate logout there is no "back": whoever logs
 * in next on this device starts from the home page, not the previous user's page.
 *
 * The home address itself is the exception: a visitor there sees what CollabDocs is, unless
 * the login page has something to tell them (their session ended, their password changed).
 */
export function RequireAuth() {
  const session = useSession()
  const location = useLocation()

  if (session.isPending) return <FullScreenSpinner />
  if (session.isError) {
    return (
      <ServerUnavailable
        error={session.error}
        onRetry={() => void session.refetch()}
        retrying={session.isFetching}
      />
    )
  }

  if (session.data.status === 'anonymous') {
    const { reason } = session.data
    if (location.pathname === '/' && reason !== 'expired' && reason !== 'password-changed') {
      return (
        <Suspense fallback={<FullScreenSpinner />}>
          <LandingPage />
        </Suspense>
      )
    }
    if (reason === 'signed-out' || reason === 'password-changed') {
      return <Navigate to="/login" replace />
    }
    const state: ReturnToState = {
      from: `${location.pathname}${location.search}${location.hash}`,
    }
    return <Navigate to="/login" replace state={state} />
  }

  return (
    <>
      {/* Keyed by account: another sign-in starts a fresh connection. */}
      <Suspense fallback={null}>
        <LiveSession key={session.data.user.id} />
      </Suspense>
      <Outlet />
    </>
  )
}

/**
 * Pages only for signed-out visitors (login, register, ...). A signed-in user is sent on to
 * the page they originally asked for, or home.
 */
export function GuestOnly() {
  const session = useSession()
  const location = useLocation()

  if (session.isPending) return <FullScreenSpinner />
  if (session.isError) {
    return (
      <ServerUnavailable
        error={session.error}
        onRetry={() => void session.refetch()}
        retrying={session.isFetching}
      />
    )
  }

  if (session.data.status === 'authenticated') {
    const from = (location.state as ReturnToState | null)?.from
    return <Navigate to={safeReturnPath(from)} replace />
  }

  return <Outlet />
}

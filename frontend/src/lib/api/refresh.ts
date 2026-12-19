import { ApiError } from './api-error'
import { setAccessToken } from './token-store'

const REFRESH_URL = '/api/auth/refresh'

/** Shared by every tab of this site; only one tab refreshes at a time. */
const REFRESH_LOCK_NAME = 'collabdocs:auth-refresh'

/** Wait before the single retry after losing a refresh race (well inside the server's 15s grace). */
const CONCURRENT_REFRESH_RETRY_MS = 300

/**
 * The backend rotates the refresh cookie on every refresh and treats a reused cookie as theft
 * (outside a 15s grace window it revokes every session). Two refreshes must therefore never
 * race:
 * - within this tab, concurrent callers share one in-flight request;
 * - across tabs, the Web Locks API runs refreshes one after another, so each tab sends the
 *   cookie the previous tab just received.
 */
let inFlight: Promise<string | null> | null = null

/**
 * Gets a new access token using the refresh cookie and stores it.
 * Resolves to the token, or to null when there is no usable session (the user must log in).
 * Rejects with an ApiError for temporary problems (network, rate limit, server error), which
 * must not log the user out.
 */
export function refreshAccessToken(): Promise<string | null> {
  if (!inFlight) {
    inFlight = runExclusively().finally(() => {
      inFlight = null
    })
  }
  return inFlight
}

async function runExclusively(): Promise<string | null> {
  if (typeof navigator !== 'undefined' && navigator.locks) {
    const token: string | null = await navigator.locks.request(REFRESH_LOCK_NAME, () =>
      requestRefresh(true),
    )
    return token
  }
  return requestRefresh(true)
}

async function requestRefresh(retryIfRaced: boolean): Promise<string | null> {
  let response: Response
  try {
    response = await fetch(REFRESH_URL, {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json' },
    })
  } catch {
    throw ApiError.network()
  }

  const body = await readJson(response)

  if (response.ok) {
    const token = (body as { data?: { accessToken?: unknown } } | null)?.data?.accessToken
    if (typeof token !== 'string' || token.length === 0) {
      throw new ApiError('Unexpected response from the server.', response.status)
    }
    setAccessToken(token)
    return token
  }

  const message =
    (body as { error?: { message?: unknown } } | null)?.error?.message ?? ''

  if (response.status === 401 || response.status === 403) {
    // Lost a race with another request that rotated the cookie a moment ago (only possible
    // where Web Locks are unavailable). Its response carries the new cookie, so try once more.
    if (retryIfRaced && typeof message === 'string' && /already refreshed/i.test(message)) {
      await delay(CONCURRENT_REFRESH_RETRY_MS)
      return requestRefresh(false)
    }
    return null
  }

  const retryAfter = Number(response.headers.get('Retry-After'))
  throw new ApiError(
    typeof message === 'string' && message ? message : 'Could not restore your session.',
    response.status,
    [],
    Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : null,
  )
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json()
  } catch {
    return null
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

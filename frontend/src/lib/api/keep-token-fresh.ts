import { refreshAccessToken } from './refresh'
import { getAccessToken, notifySessionExpired, onAccessTokenChange } from './token-store'

/** Renew this long before the token expires (at most a third of its lifetime). */
const MAX_LEAD_MS = 90_000
/** Never renew more often than this, whatever the clocks say. */
const MIN_DELAY_MS = 10_000
/** After a temporary failure (offline, server busy), try again after this long. */
const RETRY_MS = 15_000

interface TokenTimes {
  issuedAtMs: number | null
  expiresAtMs: number
}

/**
 * Reads `iat` and `exp` from the token's payload. Nothing here is trusted for security: the
 * server checks the signature; the times only decide when to renew.
 */
export function readTokenTimes(token: string): TokenTimes | null {
  const payload = token.split('.')[1]
  if (!payload) return null
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=')
    const claims = JSON.parse(atob(padded)) as { exp?: unknown; iat?: unknown }
    if (typeof claims.exp !== 'number') return null
    return {
      expiresAtMs: claims.exp * 1000,
      issuedAtMs: typeof claims.iat === 'number' ? claims.iat * 1000 : null,
    }
  } catch {
    return null
  }
}

/**
 * While signed in, renews the access token shortly before it expires instead of waiting for a
 * request to fail with 401. The live connection hands each new token to the server, so it is
 * never cut off at expiry. Returns a function that stops it.
 *
 * Background tabs may run timers late, so the renewal is also checked when the tab becomes
 * visible again or the network comes back.
 */
export function keepAccessTokenFresh(): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let dueAt: number | null = null

  const stopTimer = () => {
    clearTimeout(timer)
    timer = undefined
  }

  const schedule = (token: string | null) => {
    stopTimer()
    dueAt = null
    if (!token) return
    const times = readTokenTimes(token)
    if (!times) return

    const lifetime = times.issuedAtMs === null ? 0 : times.expiresAtMs - times.issuedAtMs
    const lead = lifetime > 0 ? Math.min(MAX_LEAD_MS, lifetime / 3) : MAX_LEAD_MS
    dueAt = times.expiresAtMs - lead
    timer = setTimeout(renew, Math.max(dueAt - Date.now(), MIN_DELAY_MS))
  }

  const renew = () => {
    stopTimer()
    refreshAccessToken().then(
      (token) => {
        // The new token was stored, which scheduled the next renewal (onAccessTokenChange).
        if (token !== null) return
        // The session is over (expired or revoked). Signed out on purpose already: nothing to do.
        if (getAccessToken() !== null) notifySessionExpired()
      },
      () => {
        // Temporary problem: keep the current token and try again shortly.
        if (getAccessToken() !== null && timer === undefined) {
          timer = setTimeout(renew, RETRY_MS)
        }
      },
    )
  }

  const checkOverdue = () => {
    if (document.visibilityState !== 'visible') return
    if (dueAt !== null && Date.now() >= dueAt) renew()
  }

  schedule(getAccessToken())
  const unsubscribe = onAccessTokenChange(schedule)
  document.addEventListener('visibilitychange', checkOverdue)
  window.addEventListener('online', checkOverdue)

  return () => {
    stopTimer()
    unsubscribe()
    document.removeEventListener('visibilitychange', checkOverdue)
    window.removeEventListener('online', checkOverdue)
  }
}

/**
 * The access token lives only in memory (never localStorage or sessionStorage), so a script
 * injected into the page cannot read it from storage. A page reload loses it; the session is
 * then restored from the HttpOnly refresh cookie (see refresh.ts).
 */
let accessToken: string | null = null

type Listener = () => void
type TokenListener = (token: string | null) => void
const tokenListeners = new Set<TokenListener>()

export function getAccessToken(): string | null {
  return accessToken
}

export function setAccessToken(token: string): void {
  changeToken(token)
}

export function clearAccessToken(): void {
  changeToken(null)
}

/**
 * Called with the new token (or null once cleared) whenever it changes: the refresh timer
 * schedules the next renewal, the live connection hands the new token to the server.
 */
export function onAccessTokenChange(listener: TokenListener): () => void {
  tokenListeners.add(listener)
  return () => {
    tokenListeners.delete(listener)
  }
}

function changeToken(token: string | null): void {
  if (token === accessToken) return
  accessToken = token
  for (const listener of tokenListeners) listener(token)
}

// ─── Session expiry ──────────────────────────────────────────────────────────
// Raised when the refresh cookie can no longer be used (expired, revoked, logged out
// elsewhere). The app listens and sends the user to the login page.

const sessionExpiredListeners = new Set<Listener>()

export function onSessionExpired(listener: Listener): () => void {
  sessionExpiredListeners.add(listener)
  return () => {
    sessionExpiredListeners.delete(listener)
  }
}

export function notifySessionExpired(): void {
  clearAccessToken()
  for (const listener of sessionExpiredListeners) listener()
}

import { io } from 'socket.io-client'
import { refreshAccessToken } from '@/lib/api/refresh'
import { getAccessToken, onAccessTokenChange } from '@/lib/api/token-store'

/** The answer to an event sent with an acknowledgement. */
export type AckResult<T> =
  | { success: true; data: T }
  | { success: false; error: { code: string; message: string } }

/** The server accepts one `auth:renew` per 10 s on a connection; a little margin on top. */
const RENEW_GAP_MS = 10_500
const ACK_TIMEOUT_MS = 10_000
/** Waits before trying again after the server refused the connection, growing each time. */
const RETRY_DELAYS_MS = [0, 2_000, 5_000, 15_000, 30_000]

/** Refusals that a fresh access token fixes. */
const TOKEN_PROBLEM = /token is missing|expired|invalid access token|revoked/i
/** Refusals no retry can fix. */
const PERMANENT_PROBLEM = /no longer exists/i

/** The token the server holds for the current connection (sent at the handshake or renewed). */
let serverToken: string | null = null

/**
 * The one live connection of this tab, shared by every feature: lists listen for workspace
 * events on it, the editor (module 6b) syncs documents over it. Same origin, so the dev server
 * proxies it to the backend. WebSocket only: no long-polling fallback, so several backend
 * instances never need sticky sessions.
 */
export const liveSocket = io({
  autoConnect: false,
  transports: ['websocket'],
  // Asked again on every (re)connection attempt, so it always sends the latest token.
  auth: (send) => {
    serverToken = getAccessToken()
    send({ token: serverToken })
  },
})

export interface LiveConnectionOptions {
  /** Connected again after a gap: events may have been missed, so cached data may be stale. */
  onReconnected: () => void
}

/**
 * Keeps the live connection open while signed in. Returns a function that closes it.
 *
 * - A new access token (refreshed before expiry, see keep-token-fresh.ts) is handed to the
 *   server with `auth:renew`: the connection stays up, nothing is resynced.
 * - Dropped connections (network, server restart) are reopened by socket.io itself.
 * - If the server ends the connection (token expired, password changed, session revoked) or
 *   refuses it, the token is refreshed and the connection reopened. When the session is over
 *   the refresh fails, the connection stays closed, and the app signs out on its next request.
 */
export function openLiveConnection({ onReconnected }: LiveConnectionOptions): () => void {
  let closed = false
  let connectedBefore = false
  let refusals = 0
  let lastRenewAt = 0
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let renewTimer: ReturnType<typeof setTimeout> | undefined

  const connect = () => {
    if (!closed && getAccessToken() !== null && !liveSocket.connected) liveSocket.connect()
  }

  const refreshThenConnect = () => {
    refreshAccessToken().then(
      (token) => {
        if (token !== null) connect()
      },
      // Temporary problem (offline, server busy): wait, then try again.
      () => retryLater(refreshThenConnect),
    )
  }

  const retryLater = (attempt: () => void) => {
    clearTimeout(retryTimer)
    if (closed) return
    const delay = RETRY_DELAYS_MS[Math.min(refusals, RETRY_DELAYS_MS.length - 1)]
    refusals += 1
    retryTimer = setTimeout(attempt, delay)
  }

  const renew = () => {
    clearTimeout(renewTimer)
    const token = getAccessToken()
    if (closed || !liveSocket.connected || token === null || token === serverToken) return

    const wait = lastRenewAt + RENEW_GAP_MS - Date.now()
    if (wait > 0) {
      renewTimer = setTimeout(renew, wait)
      return
    }
    lastRenewAt = Date.now()

    liveSocket
      .timeout(ACK_TIMEOUT_MS)
      .emitWithAck('auth:renew', { token })
      .then(
        (result: AckResult<{ expiresAt: number }>) => {
          if (result.success) {
            serverToken = token
            renew() // another token may have arrived meanwhile
          } else if (result.error.code === 'RATE_LIMITED' || result.error.code === 'INTERNAL_ERROR') {
            renewTimer = setTimeout(renew, RENEW_GAP_MS)
          }
          // UNAUTHORIZED (token revoked): nothing to do here. The server ends the connection when
          // the old token expires, and reconnecting then finds out whether the session survived.
        },
        // No answer (the connection dropped): reconnecting sends the latest token anyway.
        () => {},
      )
  }

  const onConnect = () => {
    refusals = 0
    lastRenewAt = 0 // the server's limit is per connection
    if (connectedBefore) onReconnected()
    connectedBefore = true
    renew() // the token may have changed during the handshake
  }

  const onDisconnect = (reason: string) => {
    if (closed) return
    // Ended by the server: socket.io does not reconnect by itself. Any other reason (network,
    // server restart): it does, asking `auth` for the latest token.
    if (reason === 'io server disconnect') refreshThenConnect()
  }

  const onConnectError = (error: Error) => {
    // Still active: a temporary failure that socket.io retries by itself.
    if (closed || liveSocket.active) return
    if (PERMANENT_PROBLEM.test(error.message)) return
    retryLater(TOKEN_PROBLEM.test(error.message) ? refreshThenConnect : connect)
  }

  liveSocket.on('connect', onConnect)
  liveSocket.on('disconnect', onDisconnect)
  liveSocket.on('connect_error', onConnectError)
  const stopWatchingToken = onAccessTokenChange(renew)
  connect()

  return () => {
    closed = true
    clearTimeout(retryTimer)
    clearTimeout(renewTimer)
    stopWatchingToken()
    liveSocket.off('connect', onConnect)
    liveSocket.off('disconnect', onDisconnect)
    liveSocket.off('connect_error', onConnectError)
    liveSocket.disconnect()
    serverToken = null
  }
}

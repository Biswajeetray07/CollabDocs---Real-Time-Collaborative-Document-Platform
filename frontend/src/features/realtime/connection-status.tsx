import { useEffect, useState, useSyncExternalStore } from 'react'
import { Spinner } from '@/components/ui/spinner'
import { liveSocket } from './socket'

/** Short drops (a server restart, switching networks) heal on their own: say nothing first. */
const QUIET_FOR_MS = 4_000

function subscribeToNetwork(onChange: () => void) {
  window.addEventListener('online', onChange)
  window.addEventListener('offline', onChange)
  return () => {
    window.removeEventListener('online', onChange)
    window.removeEventListener('offline', onChange)
  }
}

function subscribeToLiveConnection(onChange: () => void) {
  liveSocket.on('connect', onChange)
  liveSocket.on('disconnect', onChange)
  return () => {
    liveSocket.off('connect', onChange)
    liveSocket.off('disconnect', onChange)
  }
}

/**
 * A small pill in the top bar, shown only when something is wrong: "Offline" (no network), or
 * "Reconnecting…" when the live connection (chat, comments, live lists) has been down for a
 * few seconds. Everything reloads by itself once it is back.
 */
export function ConnectionStatus() {
  const online = useSyncExternalStore(subscribeToNetwork, () => navigator.onLine)
  const connected = useSyncExternalStore(subscribeToLiveConnection, () => liveSocket.connected)

  // Each time the connection goes down starts a new quiet period.
  const [wasConnected, setWasConnected] = useState(connected)
  const [drop, setDrop] = useState(0)
  if (wasConnected !== connected) {
    setWasConnected(connected)
    if (!connected) setDrop((count) => count + 1)
  }
  const [lateDrop, setLateDrop] = useState(-1)

  useEffect(() => {
    if (connected) return
    const timer = setTimeout(() => setLateDrop(drop), QUIET_FOR_MS)
    return () => clearTimeout(timer)
  }, [connected, drop])

  const reconnecting = !connected && lateDrop === drop

  return (
    <div role="status" aria-live="polite" className="flex shrink-0 items-center">
      {!online ? (
        <span
          title="No internet connection. Live updates resume when you're back online."
          className="flex h-7 items-center gap-1.5 rounded-full bg-amber-wash px-2.5 text-caption font-medium whitespace-nowrap text-amber-deep"
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-amber" />
          Offline
        </span>
      ) : reconnecting ? (
        <span
          title="Live updates are paused while CollabDocs reconnects."
          className="flex h-7 items-center gap-1.5 rounded-full bg-surface-soft px-2.5 text-caption font-medium whitespace-nowrap text-ink-muted"
        >
          <Spinner className="size-3" />
          <span className="hidden sm:inline">Reconnecting…</span>
          <span className="sr-only sm:hidden">Reconnecting</span>
        </span>
      ) : null}
    </div>
  )
}

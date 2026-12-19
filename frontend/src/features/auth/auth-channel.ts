/**
 * Tells the other open tabs of this site about logins, logouts and profile changes, so every
 * tab shows the same account. A BroadcastChannel never delivers a message back to the tab that
 * sent it.
 */
export type AuthBroadcast =
  | { type: 'signed-in'; userId: string }
  | { type: 'signed-out' }
  | { type: 'profile-updated'; userId: string }

const CHANNEL_NAME = 'collabdocs:auth'

let channel: BroadcastChannel | null = null

function getChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === 'undefined') return null
  channel ??= new BroadcastChannel(CHANNEL_NAME)
  return channel
}

export function broadcastAuth(message: AuthBroadcast): void {
  try {
    getChannel()?.postMessage(message)
  } catch {
    // Other tabs catch up on their next request; nothing else to do.
  }
}

export function onAuthBroadcast(listener: (message: AuthBroadcast) => void): () => void {
  const target = getChannel()
  if (!target) return () => {}

  const handle = (event: MessageEvent<unknown>) => {
    if (isAuthBroadcast(event.data)) listener(event.data)
  }
  target.addEventListener('message', handle)
  return () => target.removeEventListener('message', handle)
}

function isAuthBroadcast(value: unknown): value is AuthBroadcast {
  if (typeof value !== 'object' || value === null) return false
  const message = value as Record<string, unknown>
  if (message.type === 'signed-out') return true
  return (
    (message.type === 'signed-in' || message.type === 'profile-updated') &&
    typeof message.userId === 'string'
  )
}

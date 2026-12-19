import type { Awareness } from 'y-protocols/awareness'

/** Someone with the document open (one entry per person, however many tabs they use). */
export interface Person {
  id: string
  name: string
  color: string
}

/**
 * Caret and avatar colours: the app's accents, darkened where needed so white name labels stay
 * readable, then their deep shades. `#rrggbb` only: the caret extension refuses anything else.
 */
const PRESENCE_COLORS = [
  '#0e95a3', // cyan
  '#c27c00', // amber
  '#e0435a', // coral
  '#0a86c4', // sky
  '#075c64', // cyan, deep
  '#8a5300', // amber, deep
  '#8a1630', // coral, deep
  '#005a89', // sky, deep
] as const

/** The same person gets the same colour on every screen. */
export function presenceColor(userId: string): string {
  let hash = 0
  for (let index = 0; index < userId.length; index += 1) {
    hash = (hash * 31 + userId.charCodeAt(index)) >>> 0
  }
  return PRESENCE_COLORS[hash % PRESENCE_COLORS.length]
}

/**
 * Everyone else in the document, from the shared presence states. The server writes each
 * state's `user.id` and `user.name` from the account, so they can be trusted for display.
 */
export function otherPeople(awareness: Awareness, selfId: string): Person[] {
  const people = new Map<string, Person>()
  for (const [clientId, state] of awareness.getStates()) {
    if (clientId === awareness.clientID) continue
    const user = (state as { user?: { id?: unknown; name?: unknown } }).user
    if (typeof user?.id !== 'string' || user.id === selfId || people.has(user.id)) continue
    people.set(user.id, {
      id: user.id,
      name: typeof user.name === 'string' && user.name.trim() ? user.name : 'Someone',
      color: presenceColor(user.id),
    })
  }
  return [...people.values()].sort((a, b) => a.name.localeCompare(b.name))
}

export function samePeople(a: Person[], b: Person[]): boolean {
  return a.length === b.length && a.every((person, index) => {
    const other = b[index]
    return person.id === other.id && person.name === other.name
  })
}

/** "Ada Lovelace" → "AL", "ada" → "AD". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  if (words.length === 0) return '?'
  const letters =
    words.length >= 2 ? `${words[0][0]}${words[words.length - 1][0]}` : words[0].slice(0, 2)
  return letters.toUpperCase()
}

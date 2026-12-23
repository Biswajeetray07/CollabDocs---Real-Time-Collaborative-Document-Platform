import type { Awareness } from 'y-protocols/awareness'
import { presenceColor } from '@/features/editor/presence'

export interface Point {
  x: number
  y: number
}

/** Someone else with the board open (one entry per tab, like the carets in a text). */
export interface Teammate {
  clientId: number
  name: string
  color: string
  /** Where their mouse is on the board; null while it is somewhere else. */
  pointer: Point | null
  /** What they have selected or are typing in. */
  selected: string[]
}

/** Keeps one presence message well under the server's 16 KB. */
const MAX_ITEMS = 100
/** The new places are shared a moment after the drop; until then a box must not jump back. */
const DROP_DELAY_MS = 200
const NO_MOVES: ReadonlyMap<string, Point> = new Map()

/**
 * What people do on a board right now: mouse pointers, selections, and boxes on their way.
 * It travels with the presence of the live document and is never saved.
 */
export class BoardPresence {
  private readonly awareness: Awareness
  private teammates: Teammate[] = []
  private moving = NO_MOVES
  private listeners = new Set<() => void>()
  private dropTimer: ReturnType<typeof setTimeout> | undefined

  constructor(awareness: Awareness) {
    this.awareness = awareness
    this.read()
  }

  // ─── The others ──────────────────────────────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    if (this.listeners.size === 0) {
      this.awareness.on('change', this.onChange)
      this.read()
    }
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
      if (this.listeners.size === 0) this.awareness.off('change', this.onChange)
    }
  }

  getTeammates = (): Teammate[] => this.teammates

  /** Where boxes are while a teammate drags them. Stays the same object while nobody does. */
  getMoving = (): ReadonlyMap<string, Point> => this.moving

  private onChange = (changes: { added: number[]; updated: number[]; removed: number[] }) => {
    const changed = [...changes.added, ...changes.updated, ...changes.removed]
    if (changed.every((clientId) => clientId === this.awareness.clientID)) return
    this.read()
    for (const listener of this.listeners) listener()
  }

  private read() {
    const teammates: Teammate[] = []
    const moving = new Map<string, Point>()
    for (const [clientId, state] of this.awareness.getStates()) {
      if (clientId === this.awareness.clientID) continue
      const user = state.user as { id?: unknown; name?: unknown } | undefined
      if (typeof user?.id !== 'string') continue
      teammates.push({
        clientId,
        name: typeof user.name === 'string' && user.name.trim() ? user.name : 'Someone',
        color: presenceColor(user.id),
        pointer: toPoint(state.pointer),
        selected: toList(state.selected).filter((id) => typeof id === 'string'),
      })
      for (const item of toList(state.moving)) {
        const point = toPoint(item)
        const id = (item as { id?: unknown } | null)?.id
        if (point && typeof id === 'string') moving.set(id, point)
      }
    }
    this.teammates = teammates
    this.moving = moving.size > 0 ? moving : NO_MOVES
  }

  // ─── You ─────────────────────────────────────────────────────────────────

  point(pointer: Point | null) {
    // Alone on the board, nobody needs to know.
    if (pointer && this.teammates.length === 0) return
    this.awareness.setLocalStateField('pointer', pointer && rounded(pointer))
  }

  select(ids: string[]) {
    this.awareness.setLocalStateField('selected', ids.slice(0, MAX_ITEMS))
  }

  move(items: (Point & { id: string })[]) {
    clearTimeout(this.dropTimer)
    this.awareness.setLocalStateField(
      'moving',
      items.slice(0, MAX_ITEMS).map((item) => ({ id: item.id, ...rounded(item) })),
    )
  }

  drop() {
    clearTimeout(this.dropTimer)
    this.dropTimer = setTimeout(
      () => this.awareness.setLocalStateField('moving', []),
      DROP_DELAY_MS,
    )
  }
}

const rounded = ({ x, y }: Point): Point => ({ x: Math.round(x), y: Math.round(y) })

// Presence comes from other people's browsers: anything unexpected is left out.

const toList = (value: unknown): unknown[] =>
  Array.isArray(value) ? value.slice(0, MAX_ITEMS) : []

function toPoint(value: unknown): Point | null {
  if (typeof value !== 'object' || value === null) return null
  const { x, y } = value as { x?: unknown; y?: unknown }
  return Number.isFinite(x) && Number.isFinite(y) ? { x: x as number, y: y as number } : null
}

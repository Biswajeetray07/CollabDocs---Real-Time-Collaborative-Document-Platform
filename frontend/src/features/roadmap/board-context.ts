import { createContext, useContext } from 'react'
import type { RoadmapStore } from './roadmap-store'

/** What the things on the board need from it. */
export interface BoardContextValue {
  /** null: read-only (a viewer, or an old version). */
  store: RoadmapStore | null
  /** The box, note, text or section being typed in. */
  editingId: string | null
  /** Only ends its own editing: another one may already be the one being typed in. */
  stopEditing: (id: string) => void
}

export const BoardContext = createContext<BoardContextValue>({
  store: null,
  editingId: null,
  stopEditing: () => {},
})

export const useBoard = () => useContext(BoardContext)

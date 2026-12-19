import { useSyncExternalStore } from 'react'
import type { CommentAnchor, CommentThread } from '../types'
import type { TextRange } from './anchors'

/** The comment being written stands in the lists under this id (real ids never look like it). */
export const DRAFT_ID = ':draft'

/** A line or selection comment being written: the text is chosen, the words not yet sent. */
export interface CommentDraft {
  anchor: CommentAnchor
  quote: string
}

export interface AnchoredItem {
  id: string
  anchor: CommentAnchor
}

export interface CommentUiState {
  /** The conversation being read: highlighted strongest, its card expanded. */
  activeId: string | null
  draft: CommentDraft | null
  /** Open conversations with an anchor, plus the draft: what the editor highlights. */
  anchored: readonly AnchoredItem[]
  /** The editor shows the synced shared document (anchors can be placed). */
  live: boolean
  /** Where each anchored conversation's text is now (draft included); missing = text deleted. */
  ranges: ReadonlyMap<string, TextRange>
  /** `ranges` reflect the synced document (until then, "missing" means "not placed yet"). */
  located: boolean
  /** Anchored conversations in document order (once located). */
  order: readonly string[]
  /** Anchored conversations whose text was deleted (once located). */
  detached: ReadonlySet<string>
}

/** What the live editor tells the comments about where text is on the screen. */
export interface TextGeometry {
  /** Viewport y of the top of the text at `pos`; null if it can't be measured. */
  topOf: (pos: number) => number | null
  /** Its size changing moves the text (line wraps, images, fonts). */
  element: HTMLElement
  /** Scrolls the page so the text is in view. */
  scrollTo: (range: TextRange) => void
}

const EMPTY_RANGES: ReadonlyMap<string, TextRange> = new Map()
const EMPTY_SET: ReadonlySet<string> = new Set()
const EMPTY_LIST: readonly never[] = []

/**
 * The state shared by the editor (highlights, buttons on the text) and the comment lists (panel,
 * margin) of one open document. One per document page; the editor may be recreated (reconnect)
 * while it lives on.
 */
export class CommentUiStore {
  #state: CommentUiState = {
    activeId: null,
    draft: null,
    anchored: EMPTY_LIST,
    live: false,
    ranges: EMPTY_RANGES,
    located: false,
    order: EMPTY_LIST,
    detached: EMPTY_SET,
  }
  #threads: readonly AnchoredItem[] = EMPTY_LIST
  #listeners = new Set<() => void>()
  #layoutListeners = new Set<() => void>()
  #placesOwner: object | null = null
  #geometry: TextGeometry | null = null
  #onAttention: (() => void) | null = null

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener)
    return () => {
      this.#listeners.delete(listener)
    }
  }

  getSnapshot = () => this.#state

  #set(patch: Partial<CommentUiState>) {
    this.#state = { ...this.#state, ...patch }
    for (const listener of this.#listeners) listener()
  }

  // ---- From the page --------------------------------------------------------------------

  /** The open conversations (from the server cache). */
  setThreads(threads: readonly CommentThread[] | undefined) {
    const next: AnchoredItem[] = []
    for (const thread of threads ?? []) {
      if (thread.anchor) next.push({ id: thread.id, anchor: thread.anchor })
    }
    if (sameItems(next, this.#threads)) return
    this.#threads = next
    this.#set({ anchored: this.#withDraft(this.#state.draft) })
  }

  /** Called when someone needs to see the comments (a draft started, highlighted text clicked). */
  setAttentionHandler(handler: () => void) {
    this.#onAttention = handler
    return () => {
      if (this.#onAttention === handler) this.#onAttention = null
    }
  }

  // ---- What people do ----------------------------------------------------------------------

  activate(id: string | null) {
    if (this.#state.activeId === id) return
    this.#set({ activeId: id })
  }

  /** Highlighted text clicked: its conversation is shown. */
  focusThread(id: string) {
    this.activate(id)
    this.#onAttention?.()
  }

  /** A conversation chosen in a list: the text it is about is scrolled into view. */
  reveal(id: string) {
    this.activate(id)
    const range = this.#state.ranges.get(id)
    if (range) this.#geometry?.scrollTo(range)
  }

  startDraft(draft: CommentDraft) {
    this.#set({ draft, activeId: null, anchored: this.#withDraft(draft) })
    this.#onAttention?.()
  }

  cancelDraft() {
    if (!this.#state.draft) return
    this.#set({ draft: null, anchored: this.#withDraft(null) })
  }

  /** The draft was posted as conversation `id`: it is shown as the one being read. */
  finishDraft(id: string) {
    this.#set({ draft: null, activeId: id, anchored: this.#withDraft(null) })
  }

  #withDraft(draft: CommentDraft | null): readonly AnchoredItem[] {
    return draft ? [...this.#threads, { id: DRAFT_ID, anchor: draft.anchor }] : this.#threads
  }

  // ---- From the editor ----------------------------------------------------------------------

  setLive(live: boolean) {
    if (this.#state.live !== live) this.#set({ live })
  }

  /** The editor placed the anchored text (`owner`: that editor; an older one may still report). */
  setPlaces(owner: object, ranges: ReadonlyMap<string, TextRange>, located: boolean) {
    this.#placesOwner = owner
    const order = located ? documentOrder(this.#threads, ranges) : EMPTY_LIST
    const detached = located ? detachedOf(this.#threads, ranges) : EMPTY_SET
    this.#set({
      ranges,
      located,
      order: sameList(order, this.#state.order) ? this.#state.order : order,
      detached: sameSet(detached, this.#state.detached) ? this.#state.detached : detached,
    })
    this.notifyLayout()
  }

  /** That editor is gone. */
  clearPlaces(owner: object) {
    if (this.#placesOwner !== owner) return
    this.#placesOwner = null
    this.#set({ ranges: EMPTY_RANGES, located: false, order: EMPTY_LIST, detached: EMPTY_SET })
  }

  setGeometry(geometry: TextGeometry) {
    this.#geometry = geometry
    this.notifyLayout()
    return () => {
      if (this.#geometry === geometry) this.#geometry = null
    }
  }

  get geometry() {
    return this.#geometry
  }

  /** Text may have moved on the screen (an edit, a resize): the margin re-aligns. */
  notifyLayout() {
    for (const listener of this.#layoutListeners) listener()
  }

  onLayout(listener: () => void) {
    this.#layoutListeners.add(listener)
    return () => {
      this.#layoutListeners.delete(listener)
    }
  }
}

/** One part of the store's state; re-renders only when that part changes. */
export function useCommentUi<T>(store: CommentUiStore, select: (state: CommentUiState) => T): T {
  return useSyncExternalStore(store.subscribe, () => select(store.getSnapshot()))
}

function documentOrder(
  threads: readonly AnchoredItem[],
  ranges: ReadonlyMap<string, TextRange>,
): readonly string[] {
  const placed = threads.filter((item) => ranges.has(item.id))
  placed.sort((a, b) => {
    const left = ranges.get(a.id)!
    const right = ranges.get(b.id)!
    return left.from - right.from || left.to - right.to
  })
  return placed.map((item) => item.id)
}

function detachedOf(threads: readonly AnchoredItem[], ranges: ReadonlyMap<string, TextRange>) {
  const ids = threads.filter((item) => !ranges.has(item.id)).map((item) => item.id)
  return ids.length === 0 ? EMPTY_SET : new Set(ids)
}

function sameItems(a: readonly AnchoredItem[], b: readonly AnchoredItem[]) {
  return (
    a.length === b.length &&
    a.every(
      (item, i) =>
        item.id === b[i].id &&
        item.anchor.start === b[i].anchor.start &&
        item.anchor.end === b[i].anchor.end,
    )
  )
}

function sameList(a: readonly string[], b: readonly string[]) {
  return a.length === b.length && a.every((id, i) => id === b[i])
}

function sameSet(a: ReadonlySet<string>, b: ReadonlySet<string>) {
  if (a.size !== b.size) return false
  for (const id of a) if (!b.has(id)) return false
  return true
}

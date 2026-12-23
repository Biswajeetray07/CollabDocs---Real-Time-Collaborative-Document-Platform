import * as Y from 'yjs'
import {
  buildBoard,
  readItem,
  storedItems,
  type Board,
  type BoardItem,
  type Connection,
  type Label,
  type Note,
  type Section,
  type Side,
  type Topic,
} from './model'

export interface RoadmapSnapshot {
  board: Board
  canUndo: boolean
  canRedo: boolean
}

/** Where something goes on the board; sections also have a size. */
export interface Placement {
  id: string
  x: number
  y: number
  width?: number
  height?: number
}

export type NewItem =
  | { type: 'note'; value: Omit<Note, 'id'> }
  | { type: 'label'; value: Omit<Label, 'id'> }
  | { type: 'section'; value: Omit<Section, 'id'> }

export type ItemChanges = Partial<Omit<Topic & Note & Label & Section, 'id'>>

export interface ConnectionSides {
  sourceSide: Side
  targetSide: Side
}

/** The part of the shared document the server stores (see the backend's yjs-prosemirror.ts). */
const FRAGMENT_NAME = 'default'

/** Marks your own changes: only these can be undone, never a teammate's. */
const LOCAL = Symbol('roadmap-local')

type Attributes = Record<string, unknown>
type ItemElement = Y.XmlElement<Record<string, NonNullable<unknown>>>

/**
 * The live board of one shared document. Every box and line is its own item with its own
 * fields, so people changing different things never overwrite each other. Made once per
 * Y.Doc, and garbage-collected with it.
 */
export class RoadmapStore {
  private readonly doc: Y.Doc
  private readonly fragment: Y.XmlFragment
  private readonly undoManager: Y.UndoManager
  private readonly listeners = new Set<() => void>()
  /** Items already read, dropped when they change: unchanged ones keep their identity. */
  private readonly parsed = new WeakMap<object, BoardItem | null>()
  private elements = new Map<string, ItemElement>()
  private snapshot: RoadmapSnapshot

  constructor(doc: Y.Doc) {
    this.doc = doc
    this.fragment = doc.getXmlFragment(FRAGMENT_NAME)
    this.undoManager = new Y.UndoManager(this.fragment, { trackedOrigins: new Set([LOCAL]) })
    this.snapshot = { board: this.readBoard(), canUndo: false, canRedo: false }

    this.fragment.observeDeep((events) => {
      for (const event of events) this.parsed.delete(event.target)
      this.publish(this.readBoard())
    })
    const undoChanged = () => this.publish(this.snapshot.board)
    this.undoManager.on('stack-item-added', undoChanged)
    this.undoManager.on('stack-item-popped', undoChanged)
    // A new change after undoing: there is nothing to redo any more.
    this.undoManager.on('stack-cleared', undoChanged)
  }

  // ─── React binding (useSyncExternalStore) ────────────────────────────────

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  getSnapshot = (): RoadmapSnapshot => this.snapshot

  private publish(board: Board) {
    this.snapshot = {
      board,
      canUndo: this.undoManager.undoStack.length > 0,
      canRedo: this.undoManager.redoStack.length > 0,
    }
    for (const listener of this.listeners) listener()
  }

  private readBoard(): Board {
    const items: BoardItem[] = []
    this.elements = new Map()
    for (const child of this.fragment.toArray()) {
      if (!(child instanceof Y.XmlElement)) continue
      let item = this.parsed.get(child)
      if (item === undefined) {
        item = readItem(child.nodeName, child.getAttributes() as Attributes)
        this.parsed.set(child, item)
      }
      if (!item) continue
      items.push(item)
      const { id } = item.value
      if (!this.elements.has(id)) this.elements.set(id, child as unknown as ItemElement)
    }
    return buildBoard(items)
  }

  // ─── Changes ─────────────────────────────────────────────────────────────

  addTopic(topic: Omit<Topic, 'id'>, from?: ConnectionSides & { source: string }): string {
    const id = crypto.randomUUID()
    this.asOneStep(() => {
      this.insert('topic', { ...topic, id, x: Math.round(topic.x), y: Math.round(topic.y) })
      if (from) this.insertConnection({ ...from, target: id })
    })
    return id
  }

  /** Adds a sticky note, a text or a section. */
  add({ type, value }: NewItem): string {
    const id = crypto.randomUUID()
    this.asOneStep(() => {
      this.insert(type, { ...value, id, x: Math.round(value.x), y: Math.round(value.y) })
    })
    return id
  }

  /** Adds a whole arranged part (what the assistant drafted), undone in one go. */
  addPart({ sections, topics, connections }: Board) {
    this.asOneStep(() => {
      for (const section of sections) this.insert('section', { ...section })
      for (const topic of topics) this.insert('topic', { ...topic })
      for (const connection of connections) this.insert('connection', { ...connection })
    })
  }

  /** Typing arrives here on every key; what is typed in one go is undone in one go. */
  update(id: string, changes: ItemChanges) {
    this.doc.transact(() => this.setAttributes(id, changes), LOCAL)
  }

  /** Moves things (and resizes sections). */
  place(placements: Placement[]) {
    this.asOneStep(() => this.setPlacements(placements))
  }

  connect(connection: Omit<Connection, 'id'>) {
    this.asOneStep(() => this.insertConnection(connection))
  }

  /** Deletes boxes, lines and the rest by id. A box takes its lines with it; a section only itself. */
  remove(ids: string[]) {
    const gone = new Set(ids)
    for (const { id, source, target } of this.snapshot.board.connections) {
      if (gone.has(source) || gone.has(target)) gone.add(id)
    }
    const doomed = new Set([...gone].map((id) => this.elements.get(id)))
    this.asOneStep(() => {
      const children = this.fragment.toArray()
      // From the end, so the positions still to come stay right.
      for (let index = children.length - 1; index >= 0; index -= 1) {
        if (doomed.has(children[index] as unknown as ItemElement)) this.fragment.delete(index)
      }
    })
  }

  /** Moves things and re-attaches lines together (Tidy up). */
  arrange(placements: Placement[], sides: Map<string, ConnectionSides>) {
    this.asOneStep(() => {
      this.setPlacements(placements)
      for (const [id, side] of sides) this.setAttributes(id, { ...side })
    })
  }

  undo() {
    this.undoManager.undo()
  }

  redo() {
    this.undoManager.redo()
  }

  /**
   * Builds the live board from stored content (a restored version). Only into an empty one:
   * after a reconnect the content may already be here. Not undoable.
   */
  seed(content: unknown) {
    if (this.fragment.length > 0) return
    this.doc.transact(() => {
      for (const { type, attrs } of storedItems(content)) this.insert(type, attrs)
    })
  }

  // ─── Helpers (inside a transaction) ──────────────────────────────────────

  /** One change for everyone, and one undo step of its own. */
  private asOneStep(change: () => void) {
    this.undoManager.stopCapturing()
    this.doc.transact(change, LOCAL)
  }

  private insertConnection(connection: Omit<Connection, 'id'>) {
    this.insert('connection', { ...connection, id: crypto.randomUUID() })
  }

  private insert(type: string, attributes: Attributes) {
    const element = new Y.XmlElement(type) as unknown as ItemElement
    for (const [name, value] of Object.entries(attributes)) {
      if (value !== null && value !== undefined) element.setAttribute(name, value)
    }
    this.fragment.push([element as unknown as Y.XmlElement])
  }

  private setPlacements(placements: Placement[]) {
    for (const { id, x, y, width, height } of placements) {
      this.setAttributes(id, { x, y, width, height })
    }
  }

  private setAttributes(id: string, attributes: Attributes) {
    const element = this.elements.get(id)
    if (!element) return
    for (const [name, raw] of Object.entries(attributes)) {
      if (raw === null || raw === undefined) continue
      // Positions are kept in whole pixels.
      const value = typeof raw === 'number' ? Math.round(raw) : raw
      if (element.getAttribute(name) !== value) element.setAttribute(name, value)
    }
  }
}

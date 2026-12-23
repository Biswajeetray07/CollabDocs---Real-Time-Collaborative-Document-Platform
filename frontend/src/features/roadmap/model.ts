/*
 * What a roadmap is made of. It is stored like any document, as { type: 'doc', content: [...] },
 * with one item per thing on the board, so live editing, versions and restoring need nothing
 * special:
 *   { type: 'topic',      attrs: { id, title, description, status, kind, links, x, y } }
 *   { type: 'connection', attrs: { id, source, target, sourceSide, targetSide } }
 *   { type: 'note',       attrs: { id, text, color, x, y } }
 *   { type: 'label',      attrs: { id, text, size, x, y } }   (not "text": documents use that)
 *   { type: 'section',    attrs: { id, title, color, x, y, width, height } }
 * What is in a section is not stored: it is whatever lies on it.
 * Stored values may come from anyone who can edit, so everything is checked while reading.
 */

export type TopicStatus = 'TODO' | 'IN_PROGRESS' | 'DONE' | 'SKIPPED'
/** A main topic is a stop on the main line; subtopics hang at its sides. */
export type TopicKind = 'MAIN' | 'SUB'
export type Side = 'top' | 'right' | 'bottom' | 'left'
/** The colours of sticky notes and sections. */
export type BoardColor = 'AMBER' | 'CORAL' | 'CYAN' | 'SKY' | 'GREY'
export type LabelSize = 'NORMAL' | 'HEADING'

export interface TopicLink {
  label: string
  url: string
}

export interface Topic {
  id: string
  title: string
  description: string
  status: TopicStatus
  kind: TopicKind
  links: TopicLink[]
  /** Top left corner on the board. */
  x: number
  y: number
}

export interface Connection {
  id: string
  source: string
  target: string
  /** The side of each box the line is attached to. */
  sourceSide: Side
  targetSide: Side
}

/** A sticky note. */
export interface Note {
  id: string
  text: string
  color: BoardColor
  x: number
  y: number
}

/** Plain text on the board. */
export interface Label {
  id: string
  text: string
  size: LabelSize
  x: number
  y: number
}

/** A titled area behind the boxes. */
export interface Section {
  id: string
  title: string
  color: BoardColor
  x: number
  y: number
  width: number
  height: number
}

export interface Board {
  topics: Topic[]
  connections: Connection[]
  notes: Note[]
  labels: Label[]
  sections: Section[]
}

export type BoardItem =
  | { type: 'topic'; value: Topic }
  | { type: 'connection'; value: Connection }
  | { type: 'note'; value: Note }
  | { type: 'label'; value: Label }
  | { type: 'section'; value: Section }

export const TOPIC_STATUSES: TopicStatus[] = ['TODO', 'IN_PROGRESS', 'DONE', 'SKIPPED']
export const SIDES: Side[] = ['top', 'right', 'bottom', 'left']
export const BOARD_COLORS: BoardColor[] = ['AMBER', 'CORAL', 'CYAN', 'SKY', 'GREY']

export const MAX_TITLE_LENGTH = 120
export const MAX_DESCRIPTION_LENGTH = 5_000
export const MAX_LINKS = 20
export const MAX_NOTE_LENGTH = 500
export const MAX_LABEL_LENGTH = 200
export const MIN_SECTION_WIDTH = 200
export const MIN_SECTION_HEIGHT = 120

export const oppositeSide: Record<Side, Side> = {
  top: 'bottom',
  right: 'left',
  bottom: 'top',
  left: 'right',
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

const text = (value: unknown) => (typeof value === 'string' ? value : '')
const coordinate = (value: unknown) =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0

function oneOf<T extends string>(options: readonly T[], value: unknown, fallback: T): T {
  return options.find((option) => option === value) ?? fallback
}

function readLinks(value: unknown): TopicLink[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(isRecord)
    .map((link) => ({ label: text(link.label), url: text(link.url) }))
    // Web and mail addresses only, never javascript: and the like.
    .filter((link) => /^(https?|mailto):/i.test(link.url))
    .slice(0, MAX_LINKS)
}

/** One stored item, or null if it is not something this board knows. */
export function readItem(type: string, attrs: Record<string, unknown>): BoardItem | null {
  const id = text(attrs.id)
  if (!id) return null

  const position = { x: coordinate(attrs.x), y: coordinate(attrs.y) }

  switch (type) {
    case 'topic':
      return {
        type,
        value: {
          id,
          title: text(attrs.title),
          description: text(attrs.description),
          status: oneOf(TOPIC_STATUSES, attrs.status, 'TODO'),
          kind: oneOf(['MAIN', 'SUB'], attrs.kind, 'MAIN'),
          links: readLinks(attrs.links),
          ...position,
        },
      }
    case 'connection':
      return {
        type,
        value: {
          id,
          source: text(attrs.source),
          target: text(attrs.target),
          sourceSide: oneOf(SIDES, attrs.sourceSide, 'bottom'),
          targetSide: oneOf(SIDES, attrs.targetSide, 'top'),
        },
      }
    case 'note':
      return {
        type,
        value: {
          id,
          text: text(attrs.text),
          color: oneOf(BOARD_COLORS, attrs.color, 'AMBER'),
          ...position,
        },
      }
    case 'label':
      return {
        type,
        value: {
          id,
          text: text(attrs.text),
          size: oneOf(['NORMAL', 'HEADING'], attrs.size, 'NORMAL'),
          ...position,
        },
      }
    case 'section':
      return {
        type,
        value: {
          id,
          title: text(attrs.title),
          color: oneOf(BOARD_COLORS, attrs.color, 'SKY'),
          ...position,
          width: Math.max(MIN_SECTION_WIDTH, coordinate(attrs.width)),
          height: Math.max(MIN_SECTION_HEIGHT, coordinate(attrs.height)),
        },
      }
    default:
      return null
  }
}

/**
 * The board the items form. A line whose box is missing is left out (someone may delete a box
 * just as someone else connects it).
 */
export function buildBoard(items: Iterable<BoardItem>): Board {
  const board: Board = { topics: [], connections: [], notes: [], labels: [], sections: [] }
  const seen = new Set<string>()
  for (const item of items) {
    if (seen.has(item.value.id)) continue
    seen.add(item.value.id)
    switch (item.type) {
      case 'topic':
        board.topics.push(item.value)
        break
      case 'connection':
        board.connections.push(item.value)
        break
      case 'note':
        board.notes.push(item.value)
        break
      case 'label':
        board.labels.push(item.value)
        break
      case 'section':
        board.sections.push(item.value)
        break
    }
  }
  const topicIds = new Set(board.topics.map((topic) => topic.id))
  board.connections = board.connections.filter(
    ({ source, target }) => source !== target && topicIds.has(source) && topicIds.has(target),
  )
  return board
}

/** How far a group of topics is. Skipped ones don't count towards the total. */
export function progressOf(topics: Topic[]): { done: number; total: number; skipped: number } {
  const skipped = topics.filter((topic) => topic.status === 'SKIPPED').length
  const done = topics.filter((topic) => topic.status === 'DONE').length
  return { done, total: topics.length - skipped, skipped }
}

export interface StoredItem {
  type: string
  attrs: Record<string, unknown>
}

/** The items of a stored roadmap (a version, or content not live yet). */
export function storedItems(content: unknown): StoredItem[] {
  if (!isRecord(content) || !Array.isArray(content.content)) return []
  return content.content.flatMap((node: unknown) =>
    isRecord(node) && typeof node.type === 'string' && isRecord(node.attrs)
      ? [{ type: node.type, attrs: node.attrs }]
      : [],
  )
}

export function boardFromContent(content: unknown): Board {
  return buildBoard(storedItems(content).flatMap(({ type, attrs }) => readItem(type, attrs) ?? []))
}

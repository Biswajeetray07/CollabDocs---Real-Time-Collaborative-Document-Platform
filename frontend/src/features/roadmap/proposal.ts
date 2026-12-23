import { tidyUp, TOPIC_MIN_HEIGHT, TOPIC_WIDTH, type Box } from './layout'
import {
  BOARD_COLORS,
  MAX_TITLE_LENGTH,
  type Board,
  type Topic,
  type TopicKind,
  type TopicLink,
} from './model'

/*
 * Topics the assistant drafted (ai-service/app/graph/tools.py propose_roadmap), and how they are
 * laid out when they are added. Adding never moves or changes what is on the board already.
 */

export interface ProposedSubtopic {
  title: string
  description: string
  /** Workspace documents, as addresses in this app: /w/…/d/… */
  links: TopicLink[]
}

export interface ProposedTopic extends ProposedSubtopic {
  subtopics: ProposedSubtopic[]
}

export interface RoadmapProposal {
  /** The title of the topic on the board that the drafted ones hang from; null: a part of its own. */
  underTopic: string | null
  phases: { title: string; topics: ProposedTopic[] }[]
}

/** Between what is on the board and a new part below it. */
const PART_GAP = 120
const BOX_GAP = 20
/** Boxes start this far apart, only to give tidyUp their order and sides. */
const SPREAD = 1_000

/**
 * The drafted topics with their places on the board, or null if the topic they belong under is
 * gone. `boxes`: where everything on the board is, with its size on screen.
 */
export function arrangeProposal(
  proposal: RoadmapProposal,
  board: Board,
  boxes: ReadonlyMap<string, Box>,
): Board | null {
  if (proposal.underTopic === null) return arrangeBelow(proposal, board, boxes)

  const wanted = sameTitle(proposal.underTopic)
  const parent = board.topics.find((topic) => sameTitle(topic.title) === wanted)
  return parent ? arrangeBeside(proposal, parent, board, boxes) : null
}

const sameTitle = (title: string) => title.trim().split(/\s+/).join(' ').toLowerCase()

/** A new main line with a section per phase, under everything on the board. */
function arrangeBelow(
  proposal: RoadmapProposal,
  board: Board,
  boxes: ReadonlyMap<string, Box>,
): Board {
  const draft = emptyBoard()
  let row = 0
  let previous: Topic | undefined
  proposal.phases.forEach((phase, index) => {
    const firstRow = row
    for (const item of phase.topics) {
      const main = addTopic(draft, item, 'MAIN', 0, row * SPREAD)
      if (previous) connect(draft, previous, main)
      previous = main
      item.subtopics.forEach((subtopic, at) => {
        const x = at % 2 === 0 ? SPREAD : -SPREAD
        connect(draft, main, addTopic(draft, subtopic, 'SUB', x, row * SPREAD + at))
      })
      row += 1
    }
    if (!phase.title) return
    draft.sections.push({
      id: crypto.randomUUID(),
      title: phase.title.slice(0, MAX_TITLE_LENGTH),
      color: BOARD_COLORS[(index + BOARD_COLORS.indexOf('SKY')) % BOARD_COLORS.length],
      x: -2 * SPREAD,
      y: (firstRow - 0.5) * SPREAD,
      width: 4 * SPREAD,
      height: (row - firstRow) * SPREAD,
    })
  })

  const added = tidied(draft)
  if (boxes.size === 0) return moved(added, 0, 0)

  // In line with the lowest main topic; tidyUp puts the new line at x = 0.
  const lowest = board.topics
    .filter((topic) => topic.kind === 'MAIN')
    .reduce<Topic | undefined>((low, topic) => (low && low.y >= topic.y ? low : topic), undefined)
  const bottom = Math.max(...[...boxes.values()].map((box) => box.y + box.height))
  const top = Math.min(...[...added.topics, ...added.sections].map((item) => item.y))
  return moved(added, lowest ? lowest.x + TOPIC_WIDTH.MAIN / 2 : 0, bottom + PART_GAP - top)
}

/** The drafted topics as subtopics beside `parent`, on the side with more room. */
function arrangeBeside(
  proposal: RoadmapProposal,
  parent: Topic,
  board: Board,
  boxes: ReadonlyMap<string, Box>,
): Board {
  const sectionIds = new Set(board.sections.map(({ id }) => id))
  const obstacles = [...boxes].filter(([id]) => !sectionIds.has(id)).map(([, box]) => box)

  const [right, left] = [SPREAD, -SPREAD].map((x) => {
    const draft = emptyBoard()
    const root = { ...parent, x: 0, y: 0 }
    draft.topics.push(root)
    proposal.phases
      .flatMap((phase) => phase.topics)
      .forEach((item, at) => {
        const topic = addTopic(draft, item, 'SUB', x, at + 1)
        connect(draft, root, topic)
        item.subtopics.forEach((subtopic, index) => {
          connect(draft, topic, addTopic(draft, subtopic, 'SUB', 2 * x, at + index + 1))
        })
      })

    const { topics, connections } = tidied(draft, boxes.get(parent.id))
    const [placedRoot, ...fresh] = topics
    const [dx, dy] = [parent.x - placedRoot.x, parent.y - placedRoot.y]
    const down = roomBelow(
      fresh.map((topic) => ({ ...boxOf(topic), x: topic.x + dx, y: topic.y + dy })),
      obstacles,
    )
    return { down, added: moved({ ...emptyBoard(), topics: fresh, connections }, dx, dy + down) }
  })
  return left.down < right.down ? left.added : right.added
}

/** How far down the new boxes must go to cover nothing. */
function roomBelow(fresh: Box[], obstacles: Box[]): number {
  const top = Math.min(...fresh.map((box) => box.y))
  let down = 0
  for (;;) {
    const inTheWay = obstacles.filter((other) =>
      fresh.some(
        (box) =>
          box.x < other.x + other.width + BOX_GAP &&
          other.x < box.x + box.width + BOX_GAP &&
          box.y + down < other.y + other.height + BOX_GAP &&
          other.y < box.y + down + box.height + BOX_GAP,
      ),
    )
    if (inTheWay.length === 0) return down
    // Below the lowest of them, so every round goes further down.
    down = Math.max(...inTheWay.map((other) => other.y + other.height)) + BOX_GAP - top
  }
}

// ─── Building the draft ──────────────────────────────────────────────────────

const emptyBoard = (): Board => ({
  topics: [],
  connections: [],
  notes: [],
  labels: [],
  sections: [],
})

function addTopic(
  draft: Board,
  { title, description, links }: ProposedSubtopic,
  kind: TopicKind,
  x: number,
  y: number,
): Topic {
  const topic: Topic = {
    id: crypto.randomUUID(),
    title: title.slice(0, MAX_TITLE_LENGTH),
    description,
    status: 'TODO',
    kind,
    // Links on a board are whole web addresses.
    links: links.map(({ label, url }) => ({ label, url: new URL(url, window.location.origin).href })),
    x,
    y,
  }
  draft.topics.push(topic)
  return topic
}

function connect(draft: Board, source: Topic, target: Topic) {
  draft.connections.push({
    id: crypto.randomUUID(),
    source: source.id,
    target: target.id,
    // Both follow from the places (tidyUp).
    sourceSide: 'bottom',
    targetSide: 'top',
  })
}

/** A new box with about the height its title will need: it has not been drawn yet. */
function boxOf({ x, y, kind, title }: Topic): Box {
  const [lineLength, lineHeight, padding] = kind === 'MAIN' ? [22, 21, 24] : [21, 20, 20]
  const lines = Math.ceil(title.length / lineLength)
  return {
    x,
    y,
    width: TOPIC_WIDTH[kind],
    height: Math.max(TOPIC_MIN_HEIGHT[kind], padding + lines * lineHeight),
  }
}

/** The draft in the roadmap.sh arrangement. `root`: the first topic's real size, if it is drawn. */
function tidied(draft: Board, root?: Box): Board {
  const before = new Map<string, Box>()
  for (const topic of draft.topics) before.set(topic.id, boxOf(topic))
  for (const section of draft.sections) before.set(section.id, section)
  if (root) before.set(draft.topics[0].id, { ...root, x: 0, y: 0 })

  const { placements, sides } = tidyUp(draft, before)
  const places = new Map(placements.map((placement) => [placement.id, placement]))
  return {
    ...draft,
    topics: draft.topics.map((topic) => ({ ...topic, ...places.get(topic.id) })),
    sections: draft.sections.map((section) => ({ ...section, ...places.get(section.id) })),
    connections: draft.connections.map((line) => ({ ...line, ...sides.get(line.id) })),
  }
}

/** Everything moved, in whole pixels like the rest of the board. */
function moved(board: Board, dx: number, dy: number): Board {
  const move = <T extends { x: number; y: number }>(item: T): T => ({
    ...item,
    x: Math.round(item.x + dx),
    y: Math.round(item.y + dy),
  })
  return {
    ...board,
    topics: board.topics.map(move),
    sections: board.sections.map((section) => ({
      ...move(section),
      width: Math.round(section.width),
      height: Math.round(section.height),
    })),
  }
}

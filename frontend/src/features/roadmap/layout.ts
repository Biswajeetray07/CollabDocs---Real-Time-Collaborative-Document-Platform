import type { Board, Topic, TopicKind } from './model'
import type { ConnectionSides, Placement } from './roadmap-store'

/** Boxes have a fixed width per kind; their height follows the title. */
export const TOPIC_WIDTH: Record<TopicKind, number> = { MAIN: 224, SUB: 192 }
export const TOPIC_MIN_HEIGHT: Record<TopicKind, number> = { MAIN: 56, SUB: 44 }

/** Sticky notes are square until their text needs more room. */
export const NOTE_SIZE = 176
/** A new section; resized by hand after that. */
export const SECTION_SIZE = { width: 520, height: 340 }

/** Between a box and the boxes beside it, stacked boxes, and stops on the main line. */
const COLUMN_GAP = 88
const STACK_GAP = 20
const ROW_GAP = 64
/** With sections, the main line leaves room for the edges and titles of two of them. */
const SECTION_ROW_GAP = 104
const SECTION_PADDING = 28
const SECTION_TITLE_ROOM = 56

export interface Box {
  x: number
  y: number
  width: number
  height: number
}

const centreOf = (box: Box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 })
const areaOf = (box: Box) => box.width * box.height

/** Whether something is in a section: its middle lies on it. Another section must fit entirely. */
export function isInSection(section: Box, box: Box, boxIsSection: boolean): boolean {
  const right = section.x + section.width
  const bottom = section.y + section.height
  if (boxIsSection) {
    return (
      box.x >= section.x &&
      box.y >= section.y &&
      box.x + box.width <= right &&
      box.y + box.height <= bottom
    )
  }
  const { x, y } = centreOf(box)
  return x >= section.x && x <= right && y >= section.y && y <= bottom
}

/** The sides a line between two boxes should use: the ones facing each other. */
export function facingSides(from: Box, to: Box): ConnectionSides {
  const oneAboveTheOther = from.x < to.x + to.width && to.x < from.x + from.width
  if (oneAboveTheOther) {
    return from.y <= to.y
      ? { sourceSide: 'bottom', targetSide: 'top' }
      : { sourceSide: 'top', targetSide: 'bottom' }
  }
  return from.x < to.x
    ? { sourceSide: 'right', targetSide: 'left' }
    : { sourceSide: 'left', targetSide: 'right' }
}

/**
 * The roadmap.sh arrangement: main topics down the middle in their current order from top to
 * bottom, and what hangs from each one stacked beside it, on the side where it is now.
 * Boxes connected to no main topic follow at the end of the line. Notes, texts and sections
 * then follow the topics they were with (see followTopics).
 * `before`: where everything is now, with its size on screen.
 */
export function tidyUp(
  board: Board,
  before: ReadonlyMap<string, Box>,
): { placements: Placement[]; sides: Map<string, ConnectionSides> } {
  const byHeight = [...board.topics].sort((a, b) => a.y - b.y || a.x - b.x)
  const topics = new Map(byHeight.map((topic) => [topic.id, topic]))
  const connected = new Map<string, Set<string>>(byHeight.map(({ id }) => [id, new Set()]))
  for (const { source, target } of board.connections) {
    connected.get(source)?.add(target)
    connected.get(target)?.add(source)
  }

  const widthOf = (topic: Topic) => TOPIC_WIDTH[topic.kind]
  const heightOf = (topic: Topic) => before.get(topic.id)?.height ?? TOPIC_MIN_HEIGHT[topic.kind]
  const rowGap = board.sections.length > 0 ? SECTION_ROW_GAP : ROW_GAP

  // Each box hangs from the nearest one on the main line. Walking outwards also ends circles.
  const hanging = new Map<string, Topic[]>(byHeight.map(({ id }) => [id, []]))
  const seen = new Set<string>()
  function collect(line: Topic[]) {
    for (const { id } of line) seen.add(id)
    const queue = [...line]
    for (const topic of queue) {
      for (const id of connected.get(topic.id) ?? []) {
        const next = topics.get(id)
        if (!next || seen.has(id)) continue
        seen.add(id)
        hanging.get(topic.id)?.push(next)
        queue.push(next)
      }
    }
  }
  const line = byHeight.filter((topic) => topic.kind === 'MAIN')
  collect(line)
  for (const topic of byHeight) {
    if (seen.has(topic.id)) continue
    line.push(topic)
    collect([topic])
  }
  for (const list of hanging.values()) list.sort((a, b) => a.y - b.y || a.x - b.x)

  const boxes = new Map<string, Box>()

  /** The room a box needs, including what hangs from it. */
  const spanOf = (topic: Topic): number =>
    Math.max(heightOf(topic), stackHeight(hanging.get(topic.id) ?? []))
  function stackHeight(stack: Topic[]): number {
    if (stack.length === 0) return 0
    return stack.reduce((sum, topic) => sum + spanOf(topic), (stack.length - 1) * STACK_GAP)
  }

  /** Stacks boxes outwards from `edge`, centred on `middle`. */
  function placeStack(stack: Topic[], direction: 1 | -1, edge: number, middle: number) {
    let top = middle - stackHeight(stack) / 2
    for (const topic of stack) {
      const [width, height, span] = [widthOf(topic), heightOf(topic), spanOf(topic)]
      const centre = top + span / 2
      const x = direction === 1 ? edge : edge - width
      boxes.set(topic.id, { x, y: centre - height / 2, width, height })
      placeStack(
        hanging.get(topic.id) ?? [],
        direction,
        edge + direction * (width + COLUMN_GAP),
        centre,
      )
      top += span + STACK_GAP
    }
  }

  const centreX = (topic: Topic) => topic.x + widthOf(topic) / 2
  let top = 0
  for (const topic of line) {
    const [width, height] = [widthOf(topic), heightOf(topic)]
    const beside = hanging.get(topic.id) ?? []
    const left = beside.filter((item) => centreX(item) < centreX(topic))
    const right = beside.filter((item) => centreX(item) >= centreX(topic))
    const row = Math.max(height, stackHeight(left), stackHeight(right))
    const middle = top + row / 2
    boxes.set(topic.id, { x: -width / 2, y: middle - height / 2, width, height })
    placeStack(left, -1, -width / 2 - COLUMN_GAP, middle)
    placeStack(right, 1, width / 2 + COLUMN_GAP, middle)
    top += row + rowGap
  }

  const sides = new Map<string, ConnectionSides>()
  for (const { id, source, target } of board.connections) {
    const from = boxes.get(source)
    const to = boxes.get(target)
    if (from && to) sides.set(id, facingSides(from, to))
  }
  const placements: Placement[] = [...boxes].map(([id, { x, y }]) => ({ id, x, y }))
  placements.push(...followTopics(board, before, boxes))
  return { placements, sides }
}

/**
 * Where notes, texts and sections go once the topics have moved from `before` to `after`:
 * each moves along with its nearest topic (of its own section, if it is in one), and a section
 * with topics is fitted around what it had inside.
 */
function followTopics(
  board: Board,
  before: ReadonlyMap<string, Box>,
  after: ReadonlyMap<string, Box>,
): Placement[] {
  const boxesOf = (items: { id: string }[]) =>
    items.flatMap(({ id }) => {
      const box = before.get(id)
      return box ? [{ id, box }] : []
    })
  type Item = ReturnType<typeof boxesOf>[number]

  const topics = boxesOf(board.topics)
  // The smallest first: a section inside another is fitted before the one around it.
  const sections = boxesOf(board.sections).sort((a, b) => areaOf(a.box) - areaOf(b.box))
  const topicsIn = (section: Item) =>
    topics.filter((topic) => isInSection(section.box, topic.box, false))

  /** The box moved as far as the nearest of these topics has moved. */
  function moveWith(candidates: Item[], near: Box, box: Box): Box {
    const middle = centreOf(near)
    let nearest: Item | undefined
    let shortest = Infinity
    for (const topic of candidates) {
      const { x, y } = centreOf(topic.box)
      const distance = Math.hypot(x - middle.x, y - middle.y)
      if (distance < shortest) [nearest, shortest] = [topic, distance]
    }
    const target = nearest && after.get(nearest.id)
    if (!nearest || !target) return box
    return { ...box, x: box.x + target.x - nearest.box.x, y: box.y + target.y - nearest.box.y }
  }

  const moved = new Map<string, Box>()
  const loose = boxesOf([...board.notes, ...board.labels])
  for (const { id, box } of loose) {
    const home = sections.find((section) => isInSection(section.box, box, false))
    const beside = home ? topicsIn(home) : []
    // In a section without topics it moves exactly as that section does.
    if (home && beside.length === 0) moved.set(id, moveWith(topics, home.box, box))
    else moved.set(id, moveWith(home ? beside : topics, box, box))
  }

  for (const section of sections) {
    const { id, box } = section
    const inside = topicsIn(section)
    if (inside.length === 0) {
      moved.set(id, moveWith(topics, box, box))
      continue
    }
    const contents = [
      ...inside,
      ...loose.filter((item) => isInSection(box, item.box, false)),
      ...sections.filter((other) => other.id !== id && isInSection(box, other.box, true)),
    ].flatMap((item) => after.get(item.id) ?? moved.get(item.id) ?? [])
    const x = Math.min(...contents.map((item) => item.x)) - SECTION_PADDING
    const y = Math.min(...contents.map((item) => item.y)) - SECTION_TITLE_ROOM
    const right = Math.max(...contents.map((item) => item.x + item.width)) + SECTION_PADDING
    const bottom = Math.max(...contents.map((item) => item.y + item.height)) + SECTION_PADDING
    moved.set(id, { x, y, width: right - x, height: bottom - y })
  }

  const sectionIds = new Set(sections.map(({ id }) => id))
  return [...moved].map(([id, box]) =>
    sectionIds.has(id) ? { id, ...box } : { id, x: box.x, y: box.y },
  )
}

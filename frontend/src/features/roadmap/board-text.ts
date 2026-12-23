import { isInSection, NOTE_SIZE, TOPIC_MIN_HEIGHT, TOPIC_WIDTH } from './layout'
import { progressOf, type Board, type Topic, type TopicStatus } from './model'

/*
 * The board as text, for the assistant. The AI service writes stored roadmaps the same way
 * (ai-service/app/roadmap.py): keep both in the same format, or comparing the open board with
 * a saved version shows changes nobody made.
 */

const statusText: Record<TopicStatus, string> = {
  TODO: 'to do',
  IN_PROGRESS: 'in progress',
  DONE: 'done',
  SKIPPED: 'skipped',
}

interface Placed {
  x: number
  y: number
}

const byPlace = <T extends Placed>(items: T[]): T[] =>
  [...items].sort((a, b) => a.y - b.y || a.x - b.x)

const oneLine = (text: string) => text.trim().split(/\s+/).join(' ')

function progressText(topics: Topic[]): string {
  const { done, total, skipped } = progressOf(topics)
  return `${done} of ${total} topics done${skipped > 0 ? `, ${skipped} skipped` : ''}`
}

/** Boxes at their smallest: how tall they are on screen is not stored. */
const topicBox = ({ x, y, kind }: Topic) => ({
  x,
  y,
  width: TOPIC_WIDTH[kind],
  height: TOPIC_MIN_HEIGHT[kind],
})

export function boardText(board: Board): string {
  const topics = byPlace(board.topics)
  const titles = new Map(topics.map(({ id, title }) => [id, oneLine(title) || 'Untitled topic']))
  const leadsTo = new Map<string, string[]>()
  for (const { source, target } of board.connections) {
    leadsTo.set(source, [...(leadsTo.get(source) ?? []), titles.get(target) ?? ''])
  }

  function topicText(topic: Topic): string {
    const kind = topic.kind === 'SUB' ? 'subtopic' : 'main topic'
    const lines = [`- ${titles.get(topic.id)} (${kind}, ${statusText[topic.status]})`]
    const about = oneLine(topic.description)
    if (about) lines.push(`  About: ${about}`)
    for (const link of topic.links) {
      lines.push(`  Link: ${[oneLine(link.label), oneLine(link.url)].filter(Boolean).join(' ')}`)
    }
    const next = leadsTo.get(topic.id)
    if (next) lines.push(`  Leads to: ${next.join(', ')}`)
    return lines.join('\n')
  }

  const entries = [
    ...topics.map((topic) => ({ box: topicBox(topic), text: topicText(topic) })),
    ...byPlace(board.notes)
      .filter((note) => note.text.trim())
      .map(({ x, y, text }) => ({
        box: { x, y, width: NOTE_SIZE, height: NOTE_SIZE },
        text: `- Note: ${oneLine(text)}`,
      })),
    ...byPlace(board.labels)
      .filter((label) => label.text.trim())
      .map(({ x, y, text }) => ({
        box: { x, y, width: 120, height: 36 },
        text: `- Text: ${oneLine(text)}`,
      })),
  ]
  if (entries.length === 0 && board.sections.length === 0) return ''

  // Everything is listed once, under the smallest section it lies on.
  const sections = byPlace(board.sections)
  const smallestFirst = [...sections].sort((a, b) => a.width * a.height - b.width * b.height)
  const listed = new Map<string | undefined, string[]>()
  for (const { box, text } of entries) {
    const home = smallestFirst.find((section) => isInSection(section, box, false))?.id
    listed.set(home, [...(listed.get(home) ?? []), text])
  }

  const blocks = [`Roadmap: ${progressText(topics)}.`]
  for (const section of sections) {
    const inside = topics.filter((topic) => isInSection(section, topicBox(topic), false))
    blocks.push(
      [
        `## ${oneLine(section.title) || 'Untitled section'}`,
        `(${progressText(inside)})`,
        ...(listed.get(section.id) ?? []),
      ].join('\n'),
    )
  }
  const outside = listed.get(undefined)
  if (outside) {
    blocks.push([...(sections.length > 0 ? ['## Not in a section'] : []), ...outside].join('\n'))
  }
  return blocks.join('\n\n')
}

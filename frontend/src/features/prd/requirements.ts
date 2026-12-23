/*
 * What a requirement of a PRD is, apart from the editor (editor/requirement-list.ts). The
 * assistant reads one as "R2 (Must, in progress) Log in with Google" and writes it the same way;
 * ai-service/app/prosemirror.py writes stored ones alike, so change them together.
 */

export const PRIORITIES = { MUST: 'Must', SHOULD: 'Should', COULD: 'Could' } as const
export const STATUSES = { TODO: 'To do', IN_PROGRESS: 'In progress', DONE: 'Done' } as const

export type Priority = keyof typeof PRIORITIES
export type RequirementStatus = keyof typeof STATUSES

export interface Requirement {
  /** "R2". */
  id: string
  priority: Priority
  status: RequirementStatus
}

/** A requirement's attributes as they are in the document, which may hold anything. */
export function readRequirement(attrs: Record<string, unknown> | undefined): Requirement {
  const { number, priority, status } = attrs ?? {}
  return {
    id: typeof number === 'number' ? `R${number}` : 'R?',
    priority: typeof priority === 'string' && priority in PRIORITIES ? (priority as Priority) : 'MUST',
    status: typeof status === 'string' && status in STATUSES ? (status as RequirementStatus) : 'TODO',
  }
}

/** What stands before a requirement's text for the assistant. */
export function requirementLabel(attrs: Record<string, unknown> | undefined): string {
  const { id, priority, status } = readRequirement(attrs)
  return `${id} (${PRIORITIES[priority]}, ${STATUSES[status].toLowerCase()})`
}

const LABEL = /^R(?:\d+|\?)(?:\s*\(([a-z]+)(?:,\s*([a-z ]+?))?\)[:.]?|[:.])(?:\s+|$)/i

/** The label at the start of a line the assistant wrote, and what it says; null without one. */
export function parseRequirementLabel(
  text: string,
): { length: number; attrs: Partial<Pick<Requirement, 'priority' | 'status'>> } | null {
  const match = LABEL.exec(text)
  if (!match) return null
  const [label, priorityWord, statusWord] = match
  const priority = keyOf(PRIORITIES, priorityWord)
  const status = keyOf(STATUSES, statusWord)
  // Other words in the brackets belong to the text.
  if ((priorityWord && !priority) || (statusWord && !status)) return null
  return {
    length: label.length,
    attrs: { ...(priority && { priority }), ...(status && { status }) },
  }
}

function keyOf<Key extends string>(
  options: Record<Key, string>,
  word: string | undefined,
): Key | undefined {
  const keys = Object.keys(options) as Key[]
  return keys.find((key) => options[key].toLowerCase() === word?.toLowerCase())
}

/** "4 of 12 done". Requirements with no text yet don't count. */
export function progressText(requirements: { status: unknown; text: string }[]): string {
  const written = requirements.filter(({ text }) => text.trim())
  if (written.length === 0) return 'No requirements yet'
  const done = written.filter(({ status }) => status === 'DONE').length
  return `${done} of ${written.length} done`
}

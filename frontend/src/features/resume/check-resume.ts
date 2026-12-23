import type { JSONContent } from '@tiptap/react'
import { countStoredWords } from '@/features/blog/post-length'
import { checkNotes, shorten, type PaperIssue } from '@/features/paper/check-paper'
import { textOf } from '@/features/paper/numbering'
import { describeLength } from './designs'
import { ENTRY_FIELDS, ENTRY_NODE, readEntry } from './entries'
import { isEmpty } from './resume-parts'
import type { ResumeDetails } from './types'

/*
 * What a resume still needs before it is sent: only what can be told for certain. How convincing
 * it is, the assistant's strict review says.
 */

/** About two printed lines. */
const MAX_BULLET_LENGTH = 200
const MAX_BULLETS = 6
const MAX_SUMMARY_WORDS = 80

const WEAK_START =
  /^(responsible for|worked on|worked with|helped|assisted|involved in|tasked with|duties included)\b/i
const FIRST_PERSON = /^(I|My|We|Our)\s/

const isJobs = (section: string) => /\b(experience|employment|work|internships?)\b/i.test(section)
const isProjects = (section: string) => /project/i.test(section)
const isSummary = (section: string) => /^(summary|profile|about|objective)/i.test(section)

const isHeading = (block: JSONContent) => block.type === 'heading'
const levelOf = (block: JSONContent) => Number(block.attrs?.level ?? 1)

/** The text of each bullet that has some, without what is nested under it. */
const bulletsOf = (list: JSONContent | undefined): string[] =>
  list?.type === 'bulletList'
    ? (list.content ?? []).map((item) => textOf(item.content?.[0] ?? {}).trim()).filter(Boolean)
    : []

function checkDetails({ fullName, email, phone, links }: ResumeDetails): PaperIssue[] {
  const missing = [
    !fullName && 'No name',
    !email && 'No email address',
    !phone && 'No phone number',
    links.length === 0 && 'No links, such as LinkedIn or GitHub',
  ]
  return missing.filter((text) => text !== false).map((text) => ({ text, block: null }))
}

/** What is wrong with one entry; `list` is the block below it. */
function checkEntry(entry: JSONContent, list: JSONContent | undefined, section: string): string[] {
  const title = textOf(entry).trim()
  const { organisation, dates } = readEntry(entry.attrs)
  const bullets = bulletsOf(list)
  const texts: string[] = []
  if (!title) texts.push('An entry without a title')
  // A project may be your own, and often has no dates.
  if (!isProjects(section)) {
    if (!organisation.trim()) texts.push('An entry without a company, school or organisation')
    if (!dates.trim()) texts.push('An entry without dates')
  }
  if (isJobs(section) && bullets.length === 0) {
    texts.push('A job without bullets: say what you did there and what came of it')
  }
  if (bullets.length > MAX_BULLETS) {
    texts.push(`${bullets.length} bullets: keep the best ${MAX_BULLETS} or fewer`)
  }
  // Those in the title are found with the rest of the text.
  if (ENTRY_FIELDS.some((field) => readEntry(entry.attrs)[field].includes('['))) {
    texts.push('A note in brackets to fill in')
  }
  return texts
}

function checkBullet(text: string): string[] {
  const texts: string[] = []
  if (text.length > MAX_BULLET_LENGTH) {
    texts.push(`A bullet of ${text.length} characters: more than two lines are rarely read`)
  }
  if (WEAK_START.test(text)) {
    texts.push('A weak start: begin with what you did, such as “Built” or “Reduced”')
  }
  if (FIRST_PERSON.test(text)) texts.push('Bullets leave out “I” and “my”: begin with the verb')
  return texts
}

function checkText(blocks: JSONContent[]): PaperIssue[] {
  const issues: PaperIssue[] = []
  /** What was done in jobs and projects. */
  const achievements: string[] = []
  let section = ''

  blocks.forEach((block, index) => {
    const add = (texts: string[], quote?: string) => {
      for (const text of texts) {
        issues.push({ text, quote: quote ? shorten(quote) : undefined, block: index })
      }
    }

    if (isHeading(block)) {
      section = textOf(block).trim()
      const end = blocks.findIndex(
        (other, at) => at > index && isHeading(other) && levelOf(other) <= levelOf(block),
      )
      const inside = blocks.slice(index + 1, end === -1 ? undefined : end)
      if (inside.every(isEmpty)) {
        add(['Nothing is written in this section, so it is not printed'], section)
      } else if (isSummary(section)) {
        const words = countStoredWords({ content: inside })
        if (words > MAX_SUMMARY_WORDS) {
          add([`The summary has ${words} words: two to four lines are enough`])
        }
      }
      return
    }
    if (block.type === ENTRY_NODE && !isEmpty(block)) {
      const { organisation } = readEntry(block.attrs)
      add(
        checkEntry(block, blocks[index + 1], section),
        [textOf(block).trim(), organisation.trim()].filter(Boolean).join(', '),
      )
    }
    const bullets = bulletsOf(block)
    for (const text of bullets) add(checkBullet(text), text)
    if (isJobs(section) || isProjects(section)) achievements.push(...bullets)
  })

  if (achievements.length > 0 && !achievements.some((text) => /\d/.test(text))) {
    issues.push({
      text: 'No bullet has a number: how many, how much or how fast says more than any adjective',
      block: null,
    })
  }
  return issues
}

/** Everything found, in the order to work through it. `pages`: how many it is printed on. */
export function checkResume(doc: JSONContent, details: ResumeDetails, pages: number): PaperIssue[] {
  const blocks = doc.content ?? []
  return [
    ...checkDetails(details),
    ...(pages > 1 ? [{ text: describeLength(pages, details.design), block: null }] : []),
    ...checkText(blocks),
    ...checkNotes(blocks),
  ]
}

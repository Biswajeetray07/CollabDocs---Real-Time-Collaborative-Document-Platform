import type { JSONContent } from '@tiptap/react'
import { countStoredWords } from '@/features/blog/post-length'
import { citedInJson } from './citations'
import { paperFormats } from './formats'
import { gapsOf } from './found-reference'
import { textOf } from './numbering'
import { isReferencesTitle, splitPaper } from './paper-parts'
import type { PaperDetails } from './types'

/*
 * What a paper still needs before it is handed in: only what can be told for certain from its text
 * and details. Whether it is any good is for people, and the assistant's review.
 */

/** Also what is found in a resume (features/resume/check-resume.ts). */
export interface PaperIssue {
  text: string
  /** The place it is about, in the document's own words. */
  quote?: string
  /** The top-level block to show; null when it is not about the text. */
  block: number | null
}

const CITATION_NEEDED = '[citation needed]'
/** Words in square brackets, as the assistant leaves them for the author to fill in. */
const NOTE = /\[(?!\d)[^[\]]*\p{L}[^[\]]*\s[^[\]]*\]/gu
/** "[1]", "[2, 5]" or "[3–5]", typed instead of cited. */
const TYPED_CITATION = /\[[1-9]\d{0,2}(?:\s*[,–-]\s*[1-9]\d{0,2})*\]/g

const MAX_QUOTE = 120
export const shorten = (text: string) =>
  text.length > MAX_QUOTE ? `${text.slice(0, MAX_QUOTE).trimEnd()}…` : text

/** Only what was written as text: brackets in formulas and code are no notes. */
function wordsIn(node: JSONContent): string {
  if (node.type === 'codeBlock') return ''
  if (node.type === 'text') {
    return node.marks?.some(({ type }) => type === 'code') ? '' : (node.text ?? '')
  }
  return (node.content ?? []).map(wordsIn).join('')
}

const isHeading = (block: JSONContent) => block.type === 'heading'
const levelOf = (block: JSONContent) => Number(block.attrs?.level)
const titleOf = (block: JSONContent) => (isHeading(block) ? textOf(block).trim() : '')
const isEmpty = (block: JSONContent) =>
  textOf(block).trim() === '' && citedInJson(block).length === 0

/** The authors and what stands beside the text. */
function checkDetails(name: string, details: PaperDetails): PaperIssue[] {
  const { authors, keywords, course, instructor, dueDate, format } = details
  const rules = paperFormats[format]
  const texts: string[] = []

  if (/^untitled/i.test(name.trim())) texts.push('The paper has no title yet: rename the document')
  if (authors.length === 0) texts.push('No authors')
  const homeless = authors.filter(({ affiliation }) => !affiliation).map((author) => author.name)
  // MLA does not print it.
  if (format !== 'MLA' && homeless.length > 0) {
    texts.push(`No university or company for ${homeless.join(', ')}`)
  }
  // Student papers have keywords only when the teacher asks for them.
  if (!rules.hasCourse && keywords.length === 0) texts.push(`No ${rules.keywords.toLowerCase()}`)
  if (rules.hasCourse) {
    const missing = [!course && 'course', !instructor && 'teacher', !dueDate && 'date']
    const names = missing.filter(Boolean).join(', ')
    if (names) texts.push(`${rules.label} prints these on the first page, but they are empty: ${names}`)
  }
  return texts.map((text) => ({ text, block: null }))
}

function checkAbstract(blocks: JSONContent[], details: PaperDetails): PaperIssue[] {
  const { abstractLimit, hasCourse, label } = paperFormats[details.format]
  const heading = blocks.findIndex((block) => titleOf(block).toLowerCase() === 'abstract')
  if (heading === -1) {
    return abstractLimit === null || hasCourse ? [] : [{ text: 'No abstract', block: null }]
  }
  const { abstract } = splitPaper({ content: blocks })
  const words = countStoredWords({ content: abstract })
  const issues: string[] = []
  if (abstractLimit === null) {
    if (words > 0) issues.push(`${label} papers have no abstract: the pages leave it out`)
  } else if (words > abstractLimit) {
    issues.push(`The abstract has ${words} words; ${label} papers have at most ${abstractLimit}`)
  }
  if (abstractLimit !== null && abstract.some((block) => citedInJson(block).length > 0)) {
    issues.push('The abstract cites a source: it is usually read without the list of references')
  }
  return issues.map((text) => ({ text, block: heading }))
}

/** Headings with nothing under them or in the wrong place, and tables without a caption. */
function checkSections(blocks: JSONContent[], details: PaperDetails): PaperIssue[] {
  const hasAbstract = paperFormats[details.format].abstractLimit !== null
  const issues: PaperIssue[] = []
  let level: number | null = null

  blocks.forEach((block, index) => {
    if (block.type === 'table') {
      const before = blocks[index - 1]
      if (before?.type !== 'tableCaption' || isEmpty(before)) {
        issues.push({ text: 'A table without a caption', block: index })
      }
    }
    if (!isHeading(block)) return
    const title = titleOf(block)
    if (!title) {
      issues.push({ text: 'An empty heading', block: index })
      return
    }
    if (level !== null && levelOf(block) > level + 1) {
      issues.push({
        text: `This is a Heading ${levelOf(block)} right under a Heading ${level}: a level is missing`,
        quote: title,
        block: index,
      })
    }
    level = levelOf(block)

    // The list of references is drawn; and a format without an abstract leaves its heading out.
    if (isReferencesTitle(title) || (!hasAbstract && title.toLowerCase() === 'abstract')) return
    const next = blocks.findIndex(
      (other, at) => at > index && isHeading(other) && levelOf(other) <= levelOf(block),
    )
    const inside = blocks.slice(index + 1, next === -1 ? undefined : next)
    if (!inside.some((other) => isHeading(other) || !isEmpty(other))) {
      issues.push({ text: 'Nothing is written in this section', quote: title, block: index })
    }
  })
  return issues
}

/** What was left in brackets to fill in. */
export function checkNotes(blocks: JSONContent[]): PaperIssue[] {
  return blocks.flatMap((block, index) => {
    const words = wordsIn(block)
    return [...words.matchAll(NOTE)].map((match) => {
      const [note] = match
      if (note.toLowerCase() !== CITATION_NEEDED) {
        return { text: 'A note in brackets to fill in', quote: shorten(note), block: index }
      }
      // The end of the claim it stands behind.
      const before = words.slice(0, match.index).trimEnd()
      const quote = before.length > MAX_QUOTE ? `…${before.slice(-MAX_QUOTE).trimStart()}` : before
      return { text: 'A claim that needs a source', quote, block: index }
    })
  })
}

function checkSources(blocks: JSONContent[], { sources }: PaperDetails): PaperIssue[] {
  const issues: PaperIssue[] = []
  const list = blocks.findIndex((block) => isReferencesTitle(titleOf(block)))
  const cited = new Set(blocks.flatMap(citedInJson))
  const known = new Set(sources.map(({ id }) => id))

  if (cited.size === 0) issues.push({ text: 'The text cites no source', block: null })
  blocks.forEach((block, index) => {
    if (citedInJson(block).some((id) => !known.has(id))) {
      issues.push({ text: 'A citation of a source that was deleted', block: index })
    }
  })

  const typed = blocks.flatMap((block, index) =>
    list !== -1 && index > list
      ? []
      : [...wordsIn(block).matchAll(TYPED_CITATION)].map(([text]) => ({ text, index })),
  )
  if (typed.length > 0) {
    issues.push({
      text: `Citations typed as text (${typed.length}): cite with @, or use “Find references” in the assistant`,
      quote: typed[0].text,
      block: typed[0].index,
    })
  }

  if (list === -1) {
    if (cited.size > 0) {
      issues.push({ text: 'No heading “References” for the list to go under', block: null })
    }
  } else if (blocks[list + 1] && !isHeading(blocks[list + 1]) && !isEmpty(blocks[list + 1])) {
    issues.push({
      text: 'A typed list of references: “Find references” in the assistant makes sources of it',
      block: list,
    })
  }

  for (const source of sources) {
    if (!cited.has(source.id)) {
      issues.push({
        text: 'A source nobody cites: it will not be in the list of references',
        quote: shorten(source.title),
        block: null,
      })
      continue
    }
    const gaps = gapsOf(source)
    if (gaps.length > 0) {
      issues.push({
        text: `A source without ${gaps.join(', ')}`,
        quote: shorten(source.title),
        block: null,
      })
    }
  }
  return issues
}

/** Everything found, in the order to work through it. */
export function checkPaper(doc: JSONContent, name: string, details: PaperDetails): PaperIssue[] {
  const blocks = doc.content ?? []
  return [
    ...checkDetails(name, details),
    ...checkAbstract(blocks, details),
    ...checkSections(blocks, details),
    ...checkNotes(blocks),
    ...checkSources(blocks, details),
  ]
}

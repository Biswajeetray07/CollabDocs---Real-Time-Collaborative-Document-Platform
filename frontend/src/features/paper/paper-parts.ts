import type { JSONContent } from '@tiptap/react'
import { textOf } from './numbering'

/* A paper's text taken apart for its pages: formats put the abstract and references elsewhere. */

const REFERENCES = ['references', 'works cited', 'bibliography']

/** Whether this heading is the one the list of sources goes under. */
export const isReferencesTitle = (title: string) => REFERENCES.includes(title.trim().toLowerCase())

const titleOf = (block: JSONContent | undefined) =>
  block?.type === 'heading' ? textOf(block).trim().toLowerCase() : null

export interface PaperParts {
  /** The text under the "Abstract" heading, without that heading. */
  abstract: JSONContent[]
  body: JSONContent[]
  /** From the "References" heading on, with it. */
  references: JSONContent[]
}

export function splitPaper(doc: JSONContent): PaperParts {
  // Empty lines are for writing; on the pages the format sets the space between things.
  const blocks = (doc.content ?? []).filter(
    (block) => block.type !== 'paragraph' || textOf(block).trim() !== '',
  )

  const abstract: JSONContent[] = []
  let rest = blocks
  const start = blocks.findIndex((block) => titleOf(block) === 'abstract')
  if (start !== -1) {
    let end = start + 1
    while (end < blocks.length && blocks[end].type !== 'heading') end += 1
    abstract.push(...blocks.slice(start + 1, end))
    rest = [...blocks.slice(0, start), ...blocks.slice(end)]
  }

  const from = rest.findIndex((block) => isReferencesTitle(titleOf(block) ?? ''))
  return {
    abstract,
    body: from === -1 ? rest : rest.slice(0, from),
    references: from === -1 ? [] : rest.slice(from),
  }
}

/** APA: the text starts under the paper's title, without an "Introduction" heading. */
export function withoutIntroductionHeading(body: JSONContent[]): JSONContent[] {
  return titleOf(body[0]) === 'introduction' ? body.slice(1) : body
}

/** Each text once, without the empty ones. */
export const distinct = (texts: string[]) => [...new Set(texts.filter(Boolean))]

/** "A", "A and B", "A, B and C" (with a comma before "and" where the format wants one). */
export function joinNames(names: string[], lastComma = false): string {
  if (names.length < 3) return names.join(' and ')
  return `${names.slice(0, -1).join(', ')}${lastComma ? ',' : ''} and ${names.at(-1)}`
}

/** What MLA prints before the page number. */
export function surname(name: string): string {
  return name.trim().split(/\s+/).at(-1) ?? ''
}

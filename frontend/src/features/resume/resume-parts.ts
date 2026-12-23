import type { JSONContent } from '@tiptap/react'
import { textOf } from '@/features/paper/numbering'
import { ENTRY_FIELDS, ENTRY_NODE, readEntry } from './entries'
import { shortLink } from './links'
import type { ResumeDetails } from './types'

/*
 * What a resume prints, the same for its pages (build-resume.ts) and for Word (word.ts).
 */

export const CONTACT_SEPARATOR = ' | '

export interface Contact {
  text: string
  url?: string
}

/** The line below the name, without what is not filled in. */
export function contactsOf({ email, phone, city, links }: ResumeDetails): Contact[] {
  const contacts: Contact[] = [
    { text: email, url: `mailto:${email}` },
    { text: phone },
    { text: city },
    ...links.map((url) => ({ text: shortLink(url), url })),
  ]
  return contacts.filter(({ text }) => text !== '')
}

/** "Asha Devi Rao" → ["Asha Devi ", "Rao"]: the Modern design prints them differently. */
export function splitName(fullName: string): [first: string, last: string] {
  const start = fullName.lastIndexOf(' ') + 1
  return [fullName.slice(0, start), fullName.slice(start)]
}

const LISTS = ['bulletList', 'orderedList', 'taskList']

/** Nothing is written in it yet, so it is not printed. */
export function isEmpty(node: JSONContent): boolean {
  if (node.type === 'horizontalRule') return false
  if (node.type === ENTRY_NODE) {
    const fields = readEntry(node.attrs)
    if (ENTRY_FIELDS.some((field) => fields[field].trim())) return false
  }
  return textOf(node).trim() === ''
}

/** Without its empty bullets, also those of lists inside it. */
function withoutEmptyItems(node: JSONContent): JSONContent {
  if (!LISTS.includes(node.type ?? '')) return node
  const items = (node.content ?? []).filter((item) => !isEmpty(item))
  return {
    ...node,
    content: items.map((item) => {
      // An item always starts with its own line, even if only the list below it has text.
      const [first, ...rest] = item.content ?? []
      return { ...item, content: [first, ...withoutEmpty(rest)] }
    }),
  }
}

const withoutEmpty = (nodes: JSONContent[]) =>
  nodes.filter((node) => !isEmpty(node)).map(withoutEmptyItems)

/**
 * The text as it is printed: without what is still to be filled in, which are empty lines, bullets
 * and entries, and headings with nothing below them.
 */
export function printedBlocks(doc: JSONContent): JSONContent[] {
  const level = (heading: JSONContent) => Number(heading.attrs?.level ?? 1)
  const printed: JSONContent[] = []
  // From the end: whether a heading has something below it is known when it is reached.
  for (const block of withoutEmpty(doc.content ?? []).toReversed()) {
    const below = printed[0]
    const hasText = below && (below.type !== 'heading' || level(below) > level(block))
    if (block.type !== 'heading' || hasText) printed.unshift(block)
  }
  return printed
}

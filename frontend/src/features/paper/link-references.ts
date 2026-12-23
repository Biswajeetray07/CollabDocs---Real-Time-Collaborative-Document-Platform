import type { JSONContent } from '@tiptap/react'
import { inlineText } from '@/features/assistant/plain-text'
import { CITATION_NODE, writeCites, type Cite } from './cites'
import type { FoundReference } from './found-reference'
import { textOf } from './numbering'
import { distinct, isReferencesTitle } from './paper-parts'
import { nameOf } from './references'
import { append, type StructureChange } from './structure'

/*
 * Turns the typed citations of a paper ("[1]", "[2, 4-6]") into real ones, and takes out the typed
 * list of references they point to: the paper writes its own list from them. Citations by name,
 * "(Smith, 2020)", are only listed: which work they mean is not always certain.
 */

export interface LinkedText {
  /** In order. */
  changes: StructureChange[]
  /** How many places in the text now cite a source. */
  linked: number
  /** Which of the references the text cites, by their index. */
  cited: Set<number>
  /** Citations that stay text. */
  unlinked: string[]
  /** What stays under the "References" heading, although it is no reference that was found. */
  left: string[]
  /** Nothing cites the list by number, so it stays as it was typed. */
  keepsList: boolean
}

// ── Citations as they are typed ─────────────────────────────────────────────

/** White space, but not a line break. */
const SPACE = String.raw`[^\S\n]*`
const DASH = String.raw`[-–—−]`
const NUMBERS = String.raw`\d{1,3}(?:${SPACE}${DASH}${SPACE}\d{1,3})?`
const PAGES = String.raw`pp?\.${SPACE}[\divxlc]+(?:${SPACE}${DASH}${SPACE}[\divxlc]+)?`
const BRACKET = String.raw`\[${SPACE}${NUMBERS}(?:${SPACE}[,;]${SPACE}${NUMBERS})*(?:,${SPACE}${PAGES})?${SPACE}\]`
/** "[1]", "[1, 3-5]", "[1, p. 5]"; neighbours such as "[1], [2]" and "[1]–[3]" are one. */
const CITATION = new RegExp(`${BRACKET}(?:(?:${SPACE}(?:[,;]|${DASH}))?${SPACE}${BRACKET})*`, 'g')
const TOKEN = new RegExp(`(${PAGES})|(\\d{1,3})|(${DASH})`, 'g')

/** "(Smith, 2020; Lee et al., 2019)" */
const NAME_CITATION = /\([^()]*\b(?:19|20)\d{2}[a-z]?\b[^()]*\)/g

const MAX_RANGE = 100

interface TypedCite {
  number: number
  page: string
}

/** The numbers a citation stands for; null if it makes no sense as one. */
function readCitation(text: string): TypedCite[] | null {
  const cites: TypedCite[] = []
  let isRange = false
  for (const [, page, digits] of text.matchAll(TOKEN)) {
    const last = cites.at(-1)
    if (page) {
      if (last) last.page = page.replace(/^pp?\./, '').replace(/\s/g, '')
    } else if (digits) {
      const number = Number(digits)
      if (isRange && last) {
        if (number <= last.number || number - last.number > MAX_RANGE) return null
        for (let next = last.number + 1; next < number; next += 1) cites.push({ number: next, page: '' })
      }
      cites.push({ number, page: '' })
      isRange = false
    } else {
      isRange = true
    }
  }
  // Lists count from 1: "[0, 1]" is an interval.
  return cites.some(({ number }) => number === 0) ? null : cites
}

// ── Lines of text ───────────────────────────────────────────────────────────

/** Stands for a formula, a citation or code, one for each character it takes. */
const OTHER = '\uFFFC'

const isCode = (node: JSONContent) => node.marks?.some(({ type }) => type === 'code') ?? false

function plain(node: JSONContent): string {
  if (node.type === 'hardBreak') return '\n'
  if (node.type !== 'text') return OTHER
  const text = node.text ?? ''
  return isCode(node) ? OTHER.repeat(text.length) : text
}

/** The nodes from character `from` up to `to`, as `plain` counts them. */
function slice(content: JSONContent[], from: number, to: number): JSONContent[] {
  const result: JSONContent[] = []
  let at = 0
  for (const node of content) {
    const end = at + plain(node).length
    if (node.type !== 'text') {
      if (at >= from && at < to) result.push(node)
    } else {
      const text = (node.text ?? '').slice(Math.max(0, from - at), Math.max(0, to - at))
      if (text) result.push({ ...node, text })
    }
    at = end
  }
  return result
}

/** In front of the content of a list item that becomes a paragraph. */
function withLabel(node: JSONContent, label: string): JSONContent {
  const content: JSONContent[] = []
  for (const child of [{ type: 'text', text: label }, ...(node.content ?? [])]) append(content, child)
  return { ...node, content }
}

// ── The whole paper ─────────────────────────────────────────────────────────

/**
 * `blocks`: the document's top-level blocks. `places`: which of them each numbered block is in (the
 * items of a list have numbers of their own). `idOf`: the key of the source a reference became.
 */
export function linkReferences(
  blocks: JSONContent[],
  places: number[],
  references: FoundReference[],
  idOf: (index: number) => string,
): LinkedText {
  const cited = new Set<number>()
  const unlinked: string[] = []
  let linked = 0

  const indexes = new Map<number, number[]>()
  references.forEach(({ number }, index) => {
    if (number !== null) indexes.set(number, [...(indexes.get(number) ?? []), index])
  })
  const surnames = references.flatMap(({ source }) =>
    source.authors.slice(0, 1).map((author) => wordsOf(nameOf(author).surname)),
  )

  /** The sources of a citation; null if one of them is unknown, or two entries have its number. */
  function citesOf(typed: TypedCite[]): Cite[] | null {
    const found = typed.map(({ number, page }) => ({ page, entries: indexes.get(number) ?? [] }))
    if (found.some(({ entries }) => entries.length !== 1)) return null
    const cites = new Map<string, Cite>()
    for (const { page, entries } of found) {
      cited.add(entries[0])
      const id = idOf(entries[0])
      cites.set(`${id} ${page}`, { id, page })
    }
    return [...cites.values()]
  }

  function linkLine(content: JSONContent[]): JSONContent[] | null {
    const text = content.map(plain).join('')
    for (const [group] of text.matchAll(NAME_CITATION)) {
      if (surnames.some((surname) => surname.trim() && wordsOf(group).includes(surname))) {
        unlinked.push(group)
      }
    }

    const result: JSONContent[] = []
    let at = 0
    for (const match of text.matchAll(CITATION)) {
      const typed = readCitation(match[0])
      if (!typed) continue
      const cites = citesOf(typed)
      if (!cites) {
        unlinked.push(match[0])
        continue
      }
      for (const node of slice(content, at, match.index)) append(result, node)
      if (/[\p{L}\p{N})\uFFFC]$/u.test(text.slice(0, match.index))) {
        const last = result.at(-1)
        append(result, last?.type === 'text' ? { ...last, text: ' ' } : { type: 'text', text: ' ' })
      }
      result.push({ type: CITATION_NODE, attrs: { cites: writeCites(cites) } })
      at = match.index + match[0].length
      linked += 1
    }
    if (at === 0) return null
    for (const node of slice(content, at, text.length)) append(result, node)
    return result
  }

  /** The same object if nothing in it changes. */
  function linkBlock(block: JSONContent): JSONContent {
    const { content } = block
    if (!content || block.type === 'codeBlock') return block
    if (content.some(({ type }) => type === 'text')) {
      const line = linkLine(content)
      return line ? { ...block, content: line } : block
    }
    const children = content.map(linkBlock)
    return children.some((child, index) => child !== content[index])
      ? { ...block, content: children }
      : block
  }

  const isHeading = (block: JSONContent) => block.type === 'heading'
  const heading = blocks.findIndex((block) => isHeading(block) && isReferencesTitle(textOf(block)))
  const next = blocks.findIndex((block, index) => index > heading && isHeading(block))
  const start = heading === -1 ? blocks.length : heading + 1
  const end = heading === -1 || next === -1 ? blocks.length : next

  const before: StructureChange[] = []
  const after: StructureChange[] = []
  blocks.forEach((block, index) => {
    if (index >= start && index < end) return
    const node = linkBlock(block)
    const change = { from: index, to: index + 1, nodes: [node] }
    if (node !== block) (index < start ? before : after).push(change)
  })

  // The list is what the numbers in the text point to: without them it would only be lost.
  const keepsList = linked === 0
  const list = keepsList
    ? { changes: [], left: [] }
    : takeOutList(blocks, { start, end }, places, references)

  return {
    changes: [...before, ...list.changes, ...after],
    linked,
    cited,
    unlinked: distinct(unlinked),
    left: list.left,
    keepsList,
  }
}

/** Only its words, with a space around each, so "Li" is not found in "Liu". */
const wordsOf = (text: string) => ` ${text.replace(/[^\p{L}\p{M}]+/gu, ' ').trim()} `

/** Takes out the entries that were found. Everything else in the section stays. */
function takeOutList(
  blocks: JSONContent[],
  { start, end }: { start: number; end: number },
  places: number[],
  references: FoundReference[],
): { changes: StructureChange[]; left: string[] } {
  const found = new Set(references.flatMap((reference) => reference.blocks))
  const changes: StructureChange[] = []
  const left: string[] = []

  for (let index = start; index < end; index += 1) {
    const block = blocks[index]
    const items = block.content ?? []
    // Whether each numbered block in it (each item of a list) is one of the entries.
    const isFound = places.flatMap((place, at) => (place === index ? [found.has(at + 1)] : []))
    if (isFound.length > 0 && isFound.every(Boolean)) {
      changes.push({ from: index, to: index + 1, nodes: [] })
    } else if (isFound.some(Boolean) && isFound.length === items.length) {
      const nodes = items.flatMap((item, at) => {
        if (isFound[at]) return []
        left.push(inlineText(item))
        // As a paragraph: in a shorter list it would get another number.
        const [first, ...rest] = item.content ?? []
        const needsNumber = block.type === 'orderedList' && !/^\s*\[\d/.test(inlineText(item))
        return first ? [needsNumber ? withLabel(first, `[${at + 1}] `) : first, ...rest] : []
      })
      changes.push({ from: index, to: index + 1, nodes })
    } else {
      left.push(inlineText(block))
    }
  }
  return { changes, left: left.map((text) => text.trim()).filter(Boolean) }
}

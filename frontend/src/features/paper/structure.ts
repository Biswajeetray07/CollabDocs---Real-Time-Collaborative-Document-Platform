import type { JSONContent } from '@tiptap/react'
import { inlineText } from '@/features/assistant/plain-text'

/*
 * Gives pasted text the structure of a paper. The assistant only says where each part begins and
 * what it is (ai-service/app/graph/paper_structure.py); here the author's own words are moved into
 * headings, paragraphs and lists, so none of them can change on the way.
 */

export interface StructurePart {
  /** The numbered block it begins in, from 1. */
  block: number
  /** Its first words if it begins inside the block; empty if it begins with it. */
  starts: string
  kind: 'heading' | 'paragraph' | 'bullet' | 'numbered' | 'details' | 'check' | 'keep'
  /** Of a heading, or of `newHeading`. */
  level: number
  /** A heading the text lacks, to put above this part. */
  newHeading: string
}

/** Blocks `from` up to (not including) `to` of the text become `nodes`. */
export interface StructureChange {
  from: number
  to: number
  nodes: JSONContent[]
}

export interface StructuredText {
  /** In order, and none next to another. */
  changes: StructureChange[]
  /** All headings of the result. */
  outline: { text: string; level: number; isNew: boolean }[]
  /** What leaves the text: page numbers, and the authors and so on that are shown above it. */
  takenOut: string[]
  /** Tables, equations and figures that copying broke. */
  toCheck: string[]
}

/** PDFs break lines well before this many characters: a longer block is a whole paragraph. */
const MAX_LINE = 200

const HEADING_NUMBER = /^\s*(?:\d{1,2}(?:\.\d{1,2})*[.)]?|[IVXLC]+\.|[A-Z]\.)\s+/
const HEADING_END = /\s*[.:—–]\s*$/
const ITEM_MARKER = /^\s*(?:[•◦▪‣∙·*–-]|\(?\d{1,2}[.)])\s+/

const isText = (node: JSONContent) => node.type === 'paragraph' || node.type === 'heading'
const isEmpty = (node: JSONContent) => node.type === 'paragraph' && !inlineText(node).trim()

// ── Pieces of text ──────────────────────────────────────────────────────────

const isBlank = (node: JSONContent | undefined) =>
  node !== undefined &&
  (node.type === 'hardBreak' || (node.type === 'text' && !(node.text ?? '').trim()))

/** Without white space at its ends. */
function trim(content: JSONContent[]): JSONContent[] {
  const result = [...content]
  while (isBlank(result[0])) result.shift()
  while (isBlank(result.at(-1))) result.pop()
  const [first] = result
  if (first?.type === 'text') result[0] = { ...first, text: first.text?.trimStart() }
  const last = result.at(-1)
  if (last?.type === 'text') result[result.length - 1] = { ...last, text: last.text?.trimEnd() }
  return result
}

/** The characters from `from` up to `to` of a block. */
function cut(node: JSONContent, from: number, to: number): JSONContent[] {
  const result: JSONContent[] = []
  let at = 0
  for (const child of node.content ?? []) {
    if (child.type === 'text') {
      const text = (child.text ?? '').slice(Math.max(0, from - at), Math.max(0, to - at))
      if (text) result.push({ ...child, text })
    } else if (at >= from && at < to) {
      result.push(child)
    }
    at += inlineText(child).length
  }
  return trim(result)
}

/** Adds a node, as one with the text before it if both look the same. */
export function append(content: JSONContent[], node: JSONContent) {
  const last = content.at(-1)
  const marksOf = ({ marks }: JSONContent) => JSON.stringify(marks ?? [])
  if (last?.type === 'text' && node.type === 'text' && marksOf(last) === marksOf(node)) {
    content[content.length - 1] = { ...last, text: `${last.text}${node.text}` }
  } else {
    content.push(node)
  }
}

/**
 * The lines of one paragraph as one. A word split over two lines ("trans-", "lation") is whole
 * again; the hyphen stays where the rest of the text writes it too ("self-attention").
 */
function joinLines(lines: JSONContent[], allText: string): JSONContent[] {
  const result: JSONContent[] = []
  for (const line of lines) {
    const next = trim(line.content ?? [])
    const last = result.at(-1)
    const [first] = next
    if (last && first) {
      const [, before, hyphen] = /(\p{L}+)([-\u2010\u00ad])$/u.exec(last.text ?? '') ?? []
      const [after] = /^[\p{L}\p{N}]+/u.exec(first.text ?? '') ?? []
      if (!before || !after) {
        append(result, last.type === 'text' ? { ...last, text: ' ' } : { type: 'text', text: ' ' })
      } else if (
        /^\p{Ll}/u.test(after) &&
        !allText.includes(`${before}${hyphen}${after}`.toLowerCase())
      ) {
        // Never the whole text: there are letters before it.
        result[result.length - 1] = { ...last, text: last.text?.slice(0, -1) }
      }
    }
    for (const node of next) append(result, node)
  }
  return result
}

/** Takes the pattern off the text at the start or end, unless nothing would be left. */
function takeOff(content: JSONContent[], pattern: RegExp, end: 'start' | 'end'): JSONContent[] {
  const index = end === 'start' ? 0 : content.length - 1
  const node = content[index]
  if (node?.type !== 'text') return content
  const text = (node.text ?? '').replace(pattern, '')
  const rest = trim(content.toSpliced(index, 1, ...(text ? [{ ...node, text }] : [])))
  return rest.length > 0 ? rest : content
}

// ── Parts ───────────────────────────────────────────────────────────────────

interface Start extends StructurePart {
  /** Which block of the document it begins in, and at which character. */
  index: number
  offset: number
}

/** Finds where each part begins; the first one begins with the text. */
function findStarts(blocks: JSONContent[], places: number[], parts: StructurePart[]): Start[] {
  const starts: Start[] = []
  for (const part of parts) {
    const index = places[part.block - 1]
    if (index === undefined) continue
    const last = starts.at(-1)
    const after = last?.index === index ? last.offset + 1 : 0
    const isInside = part.starts !== '' && isText(blocks[index])
    const offset = isInside ? inlineText(blocks[index]).indexOf(part.starts, after) : 0
    if (offset < after || (last && index < last.index)) continue
    starts.push({ ...part, index, offset })
  }
  if (starts[0]?.index !== 0 || starts[0].offset > 0) {
    const keep = { block: 1, starts: '', kind: 'keep', level: 1, newHeading: '' } as const
    starts.unshift({ ...keep, index: 0, offset: 0 })
  }
  return starts
}

interface Piece {
  index: number
  /** The block itself if all of it belongs to the part, so what stays the same is recognised. */
  node: JSONContent
}

function piecesOf(blocks: JSONContent[], start: Start, next: Start | undefined): Piece[] {
  const end = next ?? { index: blocks.length, offset: 0 }
  const pieces: Piece[] = []
  for (let index = start.index; index < blocks.length && index <= end.index; index += 1) {
    const from = index === start.index ? start.offset : 0
    const to = index === end.index ? end.offset : Infinity
    if (to === 0) break
    if (from === 0 && to === Infinity) {
      pieces.push({ index, node: blocks[index] })
      continue
    }
    const content = cut(blocks[index], from, to)
    if (content.length > 0) pieces.push({ index, node: { ...blocks[index], content } })
  }
  return pieces
}

function toHeading(lines: JSONContent[], level: number, allText: string): JSONContent {
  const joined = joinLines(lines, allText)
  const content = takeOff(takeOff(joined, HEADING_NUMBER, 'start'), HEADING_END, 'end')
  const heading: JSONContent = { type: 'heading', attrs: { level }, content }
  const [line] = lines
  const isSame =
    line.type === 'heading' &&
    lines.length === 1 &&
    Number(line.attrs?.level) === level &&
    inlineText(line) === inlineText(heading)
  return isSame ? line : heading
}

/** What differs between the document and the new blocks: those it kept are the same objects. */
function changesBetween(blocks: JSONContent[], result: JSONContent[]): StructureChange[] {
  const indexes = new Map(blocks.map((block, index) => [block, index]))
  const changes: StructureChange[] = []
  let from = 0
  let nodes: JSONContent[] = []
  const close = (to: number) => {
    // Empty lines are not worth a change of their own.
    if (nodes.length > 0 || !blocks.slice(from, to).every(isEmpty)) changes.push({ from, to, nodes })
    nodes = []
  }
  for (const node of result) {
    const index = indexes.get(node)
    if (index === undefined) {
      nodes.push(node)
    } else {
      close(index)
      from = index + 1
    }
  }
  close(blocks.length)
  return changes
}

/**
 * `blocks`: the document's top-level blocks. `places`: which of them each numbered block is in
 * (the items of a list have numbers of their own).
 */
export function structureText(
  blocks: JSONContent[],
  places: number[],
  { parts, remove }: { parts: StructurePart[]; remove: number[] },
): StructuredText {
  const allText = blocks.map(inlineText).join('\n').toLowerCase()
  // Only lines of text: of a list, all items would go.
  const removed = new Set(
    remove.map((number) => places[number - 1]).filter((index) => blocks[index] && isText(blocks[index])),
  )
  const result: JSONContent[] = []
  const addedHeadings = new Set<JSONContent>()
  const ownLists = new Set<JSONContent>()
  const takenOut: string[] = []
  const toCheck: string[] = []

  function addItem(type: 'bulletList' | 'orderedList', lines: JSONContent[]) {
    const content = takeOff(joinLines(lines, allText), ITEM_MARKER, 'start')
    const item = { type: 'listItem', content: [{ type: 'paragraph', content }] }
    const last = result.at(-1)
    if (last?.type === type && ownLists.has(last)) {
      last.content?.push(item)
      return
    }
    const list = { type, content: [item] }
    ownLists.add(list)
    result.push(list)
  }

  const starts = findStarts(blocks, places, parts)
  starts.forEach((start, at) => {
    const pieces = piecesOf(blocks, start, starts[at + 1]).filter(({ index, node }) => {
      if (!removed.has(index)) return true
      takenOut.push(inlineText(node))
      return false
    })
    if (pieces.length === 0) return

    if (start.kind === 'details') {
      for (const { node } of pieces) {
        if (isText(node)) takenOut.push(inlineText(node))
        else result.push(node)
      }
      return
    }
    if (start.newHeading) {
      const content = [{ type: 'text', text: start.newHeading }]
      const heading = { type: 'heading', attrs: { level: start.level }, content }
      addedHeadings.add(heading)
      result.push(heading)
    }
    if (start.kind === 'keep' || start.kind === 'check') {
      if (start.kind === 'check') toCheck.push(pieces.map(({ node }) => inlineText(node)).join(' '))
      // An empty line stays anyway, unless what is beside it changes.
      result.push(...pieces.map(({ node }) => node).filter((node) => !isEmpty(node)))
      return
    }

    let { kind } = start
    let lines: JSONContent[] = []
    const endBlock = () => {
      if (lines.length === 0) return
      if (kind === 'heading') {
        result.push(toHeading(lines, start.level, allText))
        // Anything after the heading's own lines is text.
        kind = 'paragraph'
      } else if (kind === 'bullet' || kind === 'numbered') {
        addItem(kind === 'bullet' ? 'bulletList' : 'orderedList', lines)
      } else if (lines.length === 1 && lines[0].type === 'paragraph') {
        result.push(lines[0])
      } else {
        result.push({ type: 'paragraph', content: joinLines(lines, allText) })
      }
      lines = []
    }
    for (const { index, node } of pieces) {
      if (isEmpty(node)) {
        endBlock()
      } else if (!isText(node) || (node.type === 'heading' && index !== start.index)) {
        // Tables, equations and headings nobody mentioned stay what they are.
        endBlock()
        result.push(node)
      } else {
        const before = lines.at(-1)
        // Neither a whole paragraph nor a real heading goes on in the next block.
        if (before && (before.type === 'heading' || inlineText(before).length > MAX_LINE)) endBlock()
        lines.push(node)
      }
    }
    endBlock()
  })

  return {
    changes: changesBetween(blocks, result),
    outline: result
      .filter((node) => node.type === 'heading')
      .map((node) => ({
        text: inlineText(node),
        level: Number(node.attrs?.level),
        isNew: addedHeadings.has(node),
      })),
    takenOut: takenOut.map((text) => text.trim()).filter(Boolean),
    toCheck: toCheck.map((text) => text.trim()).filter(Boolean),
  }
}

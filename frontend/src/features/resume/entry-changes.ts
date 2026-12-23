import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state'
import { ENTRY_NODE } from './entries'

/*
 * Adding, moving and deleting the entries of a resume. The bullets below an entry, up to the next
 * entry or heading, belong to it. An index is that of a block of the document.
 */

const isEntry = (node: ProseMirrorNode) => node.type.name === ENTRY_NODE
const isHeading = (node: ProseMirrorNode) => node.type.name === 'heading'
const isEmptyLine = (node: ProseMirrorNode) =>
  node.type.name === 'paragraph' && node.content.size === 0

const positionOf = (doc: ProseMirrorNode, index: number) => doc.resolve(0).posAtIndex(index, 0)

/** The entry this block is or belongs to; null if it is not in one. */
export function entryAt(doc: ProseMirrorNode, index: number): number | null {
  for (let at = Math.min(index, doc.childCount - 1); at >= 0; at -= 1) {
    if (isEntry(doc.child(at))) return at
    if (isHeading(doc.child(at))) return null
  }
  return null
}

/** The first entry below this one in the same section, or null. */
function entryBelow(doc: ProseMirrorNode, index: number): number | null {
  for (let at = index + 1; at < doc.childCount; at += 1) {
    if (isEntry(doc.child(at))) return at
    if (isHeading(doc.child(at))) return null
  }
  return null
}

/** Where the entry's own blocks end. Empty lines after them are not part of it. */
function entryEnd(doc: ProseMirrorNode, index: number): number {
  let end = index + 1
  while (end < doc.childCount && !isEntry(doc.child(end)) && !isHeading(doc.child(end))) end += 1
  while (end > index + 1 && isEmptyLine(doc.child(end - 1))) end -= 1
  return end
}

/** Swaps the entry with the one above or below it; null if it is the first or last of its section. */
export function moveEntry(state: EditorState, index: number, by: -1 | 1): Transaction | null {
  const { doc, tr, selection } = state
  const first = by === 1 ? index : index > 0 ? entryAt(doc, index - 1) : null
  const second = by === 1 ? entryBelow(doc, index) : index
  if (first === null || second === null) return null

  const firstEnd = entryEnd(doc, first)
  const secondEnd = entryEnd(doc, second)
  const start = positionOf(doc, first)
  const end = positionOf(doc, secondEnd)
  const blocks = doc.children
  tr.replaceWith(start, end, [
    ...blocks.slice(second, secondEnd),
    // Empty lines between them stay between them.
    ...blocks.slice(firstEnd, second),
    ...blocks.slice(first, firstEnd),
  ])

  // The cursor goes along; from anywhere else it goes to the end of the title.
  const from = positionOf(doc, index)
  const size = positionOf(doc, entryEnd(doc, index)) - from
  const to = by === 1 ? end - size : start
  const isInside = selection.from >= from && selection.to <= from + size
  const moved = (pos: number) =>
    tr.doc.resolve(isInside ? pos - from + to : to + 1 + doc.child(index).content.size)
  return tr
    .setSelection(TextSelection.between(moved(selection.anchor), moved(selection.head)))
    .scrollIntoView()
}

/** Deletes the entry with what belongs to it. */
export function deleteEntry(state: EditorState, index: number): Transaction {
  const { doc, tr, schema } = state
  const from = positionOf(doc, index)
  const to = positionOf(doc, entryEnd(doc, index))
  if (from === 0 && to === doc.content.size) {
    return tr.replaceWith(from, to, schema.nodes.paragraph.create())
  }
  return tr.delete(from, to)
}

/**
 * A new entry below the one the cursor is in, or below its block; on an empty line, in its place.
 * It starts with a bullet unless the entry above it has none, as degrees often do.
 */
export function addEntry(state: EditorState): Transaction {
  const { doc, tr, schema, selection } = state
  const { bulletList, listItem, paragraph } = schema.nodes
  const index = Math.min(selection.$to.index(0), doc.childCount - 1)
  const current = entryAt(doc, index)
  const onEmptyLine = isEmptyLine(doc.child(index))

  const nodes = [schema.nodes[ENTRY_NODE].create()]
  if (current === null || doc.maybeChild(current + 1)?.type === bulletList) {
    nodes.push(bulletList.create(null, listItem.create(null, paragraph.create())))
  }
  const at = onEmptyLine ? index : current === null ? index + 1 : entryEnd(doc, current)
  const from = positionOf(doc, at)
  tr.replaceWith(from, onEmptyLine ? positionOf(doc, at + 1) : from, nodes)
  return tr.setSelection(TextSelection.create(tr.doc, from + 1)).scrollIntoView()
}

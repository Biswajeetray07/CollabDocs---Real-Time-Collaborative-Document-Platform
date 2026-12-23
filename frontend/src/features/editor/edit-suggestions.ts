import {
  DOMParser as DocumentParser,
  DOMSerializer,
  Fragment,
  type Attrs,
  type Node as ProseMirrorNode,
  type Schema,
} from '@tiptap/pm/model'
import { Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state'
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view'
import { Extension, type Editor, type JSONContent } from '@tiptap/react'
import { ySyncPluginKey } from '@tiptap/y-tiptap'
import { markdownToHtml } from '@/features/assistant/markdown'
import { parseRequirementLabel } from '@/features/prd/requirements'
import { ENTRY_NODE, parseEntryLine, readEntry } from '@/features/resume/entries'
import { keepEndInView } from './keep-end-in-view'
import { wordChanges, type WordChange } from './word-changes'

/*
 * Changes the assistant proposes, marked in the text for you to accept or reject: what goes in
 * red, what comes in green. They are decorations, so only you see them and nothing is saved or
 * sent to the others until you accept; an accepted change is an ordinary edit (Ctrl+Z undoes it).
 *
 * A change is only ever made to the text the assistant saw: once someone edits that block, its
 * suggestion is dropped as outdated.
 *
 * While the assistant is still writing them they are shown too, without buttons.
 */

/** A block of the document as the assistant saw it. */
export interface BlockRef {
  pos: number
  json: JSONContent
}

export interface ProposedEdit {
  id: string
  action: 'replace' | 'delete' | 'insert_after'
  /** Null: insert at the start of the document. */
  block: BlockRef | null
  /** The new Markdown (empty for delete). */
  text: string
}

export type EditOutcome = 'accepted' | 'rejected' | 'outdated' | 'replaced'

/** Told what became of each change. A change may be reported again later: the first one counts. */
type Report = (id: string, outcome: EditOutcome) => void

interface Suggestion {
  id: string
  order: number
  /** The block to change; for an insertion, both are the place it goes. */
  from: number
  to: number
  /** The block as the assistant saw it; null for an insertion. */
  original: ProseMirrorNode | null
  /** The new blocks, or list items inside a list. Empty: the block is deleted. */
  nodes: readonly ProseMirrorNode[]
  /** For a replacement: the words that differ, or null to replace the text whole. */
  words: WordChange[] | null
}

interface SuggestionsState {
  suggestions: readonly Suggestion[]
  report: Report
  /** Still being written: nothing to decide yet. */
  writing: boolean
  decorations: DecorationSet
}

type SuggestionsMeta =
  | { type: 'show'; suggestions: Suggestion[]; report: Report; writing: boolean }
  | { type: 'remove'; ids: ReadonlySet<string> }

const suggestionsKey = new PluginKey<SuggestionsState>('edit-suggestions')

/** The lists, and what each is made of. */
const ITEM_TYPES = new Map([
  ['bulletList', 'listItem'],
  ['orderedList', 'listItem'],
  ['taskList', 'taskItem'],
  ['requirementList', 'requirement'],
])

const isList = (node: ProseMirrorNode) => ITEM_TYPES.has(node.type.name)
const isListItem = (node: ProseMirrorNode) => [...ITEM_TYPES.values()].includes(node.type.name)
const isEntry = (node: ProseMirrorNode) => node.type.name === ENTRY_NODE

/** Nothing written in it yet. */
const isBlank = (node: ProseMirrorNode) =>
  !node.textContent.trim() && !(isEntry(node) && Object.values(readEntry(node.attrs)).some(Boolean))

// ── From the assistant's words to places in the document ────────────────────

export function parseBlocks(schema: Schema, markdown: string): ProseMirrorNode[] {
  const entries = ENTRY_NODE in schema.nodes
  const html = new window.DOMParser().parseFromString(markdownToHtml(markdown, { entries }), 'text/html')
  const blocks: ProseMirrorNode[] = []
  DocumentParser.fromSchema(schema)
    .parse(html.body)
    .forEach((node) => blocks.push(node))
  return blocks
}

/** A line like "R2 (Must, done) Log in" as a requirement; what it leaves out comes from `attrs`. */
function toRequirement(schema: Schema, line: Fragment, attrs: Attrs | null): ProseMirrorNode {
  const { requirement, paragraph } = schema.nodes
  const label = parseRequirementLabel(line.textBetween(0, line.size, '', '\n'))
  const text = label ? line.cut(label.length) : line
  return requirement.create({ ...attrs, ...label?.attrs }, paragraph.create(null, text))
}

/** The blocks as items for `list`, or null if they are not list material (a table, code…). */
function toItems(
  list: ProseMirrorNode,
  blocks: readonly ProseMirrorNode[],
  attrs: Attrs | null,
): ProseMirrorNode[] | null {
  const { schema } = list.type
  const itemType = schema.nodes[ITEM_TYPES.get(list.type.name) ?? 'listItem']
  const items: ProseMirrorNode[] = []
  const isRequirements = itemType.name === 'requirement'
  // Only the first keeps the number (and the rest) of the requirement it replaces.
  const addRequirement = (line: Fragment) =>
    items.push(toRequirement(schema, line, items.length === 0 ? attrs : null))

  for (const block of blocks) {
    if (isList(block)) {
      block.forEach((item) => {
        if (isRequirements) addRequirement(item.firstChild?.content ?? Fragment.empty)
        else items.push(itemType.create(item.type === itemType ? item.attrs : attrs, item.content))
      })
    } else if (block.isTextblock && !block.type.spec.code) {
      if (isRequirements) addRequirement(block.content)
      else items.push(itemType.create(attrs, schema.nodes.paragraph.create(null, block.content)))
    } else {
      return null
    }
  }
  return items
}

/** In a PRD, bulleted lists of lines like "R? (Must, to do) Log in" become requirements. */
function withRequirements(schema: Schema, blocks: ProseMirrorNode[]): ProseMirrorNode[] {
  const { requirementList } = schema.nodes
  if (!requirementList) return blocks
  return blocks.map((block) => {
    const isRequirements =
      block.type.name === 'bulletList' &&
      block.children.every((item) => parseRequirementLabel(item.textContent))
    if (!isRequirements) return block
    return requirementList.create(null, toItems(requirementList.create(), [block], null))
  })
}

/** Where the block is now: where it was, or its only copy if the text above it changed. */
function locate(doc: ProseMirrorNode, block: ProseMirrorNode, pos: number): number | null {
  if (pos <= doc.content.size && doc.nodeAt(pos)?.eq(block)) return pos
  const found: number[] = []
  doc.descendants((node, at) => {
    if (node.eq(block)) found.push(at)
    return !node.isTextblock
  })
  return found.length === 1 ? found[0] : null
}

/** The change placed in the document; null if its block is gone, changed or already like this. */
function toSuggestion(doc: ProseMirrorNode, edit: ProposedEdit, order: number): Suggestion | null {
  const { schema } = doc.type
  const { id, action, block } = edit
  let blocks = action === 'delete' ? [] : parseBlocks(schema, edit.text)
  if (action !== 'delete' && blocks.length === 0) return null
  if (!block) {
    const nodes = withRequirements(schema, blocks)
    return { id, order, from: 0, to: 0, original: null, nodes, words: null }
  }

  const original = schema.nodeFromJSON(block.json)
  const from = locate(doc, original, block.pos)
  if (from === null) return null
  const to = from + original.nodeSize
  const place = doc.resolve(from)
  const list = isList(place.parent) ? place.parent : null

  if (action === 'delete') return { id, order, from, to, original, nodes: [], words: null }

  if (action === 'insert_after') {
    // New list items join the list; anything else goes below the whole list.
    const items = list && blocks.every(isList) ? toItems(list, blocks, null) : null
    let at = items || place.depth === 0 ? to : place.after(1)
    const nodes = items ?? withRequirements(schema, blocks)
    // A new entry after another goes below that one's bullets too, or it would take them over.
    const next = nodeAt(doc, at)
    if (isEntry(original) && isEntry(nodes[0]) && next && isList(next) && !isBlank(next)) {
      at += next.nodeSize
    }
    return { id, order, from: at, to: at, original: null, nodes, words: null }
  }

  if (list) {
    const items = toItems(list, blocks, original.attrs)
    if (!items?.length || !original.firstChild || !items[0].firstChild) return null
    // Ticked, or another priority or status: shown whole, as words alone would not tell.
    const words = items[0].sameMarkup(original)
      ? wordChanges(original.firstChild, items[0].firstChild)
      : null
    if (words?.length === 0 && items.length === 1) return null
    return { id, order, from, to, original, nodes: items, words }
  }

  blocks = withRequirements(schema, blocks)
  // A heading whose marker (##) was left out is still a heading.
  if (original.type.name === 'heading' && blocks.length === 1 && blocks[0].type.name === 'paragraph') {
    blocks = [original.copy(blocks[0].content)]
  }
  // So is a table's caption, which the assistant sees as "Table: …".
  if (original.type.name === 'tableCaption' && blocks.length === 1 && blocks[0].isTextblock) {
    const label = /^table(\s+[\divxlc]+)?\s*[:.]\s*/i.exec(blocks[0].textContent)?.[0] ?? ''
    blocks = [original.copy(blocks[0].content.cut(label.length))]
  }
  // And an entry of a resume; one reworded without its bars keeps its organisation and dates.
  if (isEntry(original) && blocks[0].isTextblock && !isEntry(blocks[0])) {
    const { title, ...fields } = parseEntryLine(blocks[0].textContent) ?? {
      title: blocks[0].textContent,
      ...readEntry(original.attrs),
    }
    blocks = [original.type.create(fields, title ? schema.text(title) : null), ...blocks.slice(1)]
  }
  const words = blocks.length === 1 ? wordChanges(original, blocks[0]) : null
  if (words?.length === 0) return null
  return { id, order, from, to, original, nodes: blocks, words }
}

// ── Following the text as it changes ────────────────────────────────────────

interface Moved {
  /** Where a place between blocks is now, if it can be told: after what was added there, or before. */
  place: (pos: number, before: boolean) => number | null
  /** Where a block may be now (check that it is still the same block). */
  block: (pos: number, size: number) => number[]
}

/**
 * Where things are after a transaction. A change from the shared document (someone else's, or
 * undo) replaces the whole text in one step, so there the part that really differs is worked out.
 */
export function movedBy(tr: Transaction, before: ProseMirrorNode, after: ProseMirrorNode): Moved {
  if (tr.getMeta(ySyncPluginKey) === undefined) {
    return {
      place: (pos, before) => tr.mapping.map(pos, before ? -1 : 1),
      block: (pos) => {
        const result = tr.mapping.mapResult(pos, 1)
        return result.deletedAfter ? [] : [result.pos]
      },
    }
  }
  const start = before.content.findDiffStart(after.content)
  const end = before.content.findDiffEnd(after.content)
  if (start === null || !end) return { place: (pos) => pos, block: (pos) => [pos] }
  const changedTo = end.a + Math.max(0, start - Math.min(end.a, end.b))
  const shift = end.b - end.a
  return {
    place: (pos) => (pos <= start ? pos : pos >= changedTo ? pos + shift : null),
    // Neighbours often begin alike, so near the change a block may have moved or not. One wholly
    // in the unchanged start was there before: that is another copy, never this block.
    block: (pos, size) => [
      ...(pos <= start ? [pos] : []),
      ...(pos + shift + size > start ? [pos + shift] : []),
    ],
  }
}

/** Whether the block is still as the assistant saw it (of a list item to reword: its own line). */
function isUntouched(node: ProseMirrorNode | null, { original, nodes }: Suggestion): boolean {
  if (!node || !original) return false
  if (nodes.length === 0 || !isListItem(original)) return node.eq(original)
  return (
    node.sameMarkup(original) &&
    original.firstChild !== null &&
    node.firstChild?.eq(original.firstChild) === true
  )
}

/**
 * The suggestion at its new place, or null once its block was edited or removed. `accepted` are
 * those just made: a draft's sections often go in at one place, and must stay in order even if
 * you accept a later one first.
 */
function follow(
  doc: ProseMirrorNode,
  suggestion: Suggestion,
  moved: Moved,
  accepted: readonly Suggestion[],
): Suggestion | null {
  const { from, order, original, nodes } = suggestion
  if (original) {
    for (const pos of moved.block(from, original.nodeSize)) {
      const node = pos >= 0 ? nodeAt(doc, pos) : null
      if (node && isUntouched(node, suggestion)) {
        return { ...suggestion, from: pos, to: pos + node.nodeSize, original: node }
      }
    }
    return null
  }
  const before = accepted.some(
    (other) => !other.original && other.from === from && other.order > order,
  )
  const pos = moved.place(from, before)
  if (pos === null) return null
  const place = doc.resolve(pos)
  if (!place.parent.canReplaceWith(place.index(), place.index(), nodes[0].type)) return null
  return { ...suggestion, from: pos, to: pos }
}

// ── Making the changes ──────────────────────────────────────────────────────

const isEmptyParagraph = (node: ProseMirrorNode | null) =>
  node?.type.name === 'paragraph' && node.content.size === 0

const nodeAt = (doc: ProseMirrorNode, pos: number) =>
  pos < doc.content.size ? doc.nodeAt(pos) : null

/**
 * Where what waits at `at` to be filled in ends, as in a new PRD or resume: an empty line, or a
 * blank requirement, entry or bullet if `nodes` bring one. New blocks take its place.
 */
function blanksEnd(doc: ProseMirrorNode, at: number, nodes: readonly ProseMirrorNode[]): number {
  const next = doc.resolve(at).depth === 0 ? nodeAt(doc, at) : null
  if (!next) return at
  const end = at + next.nodeSize
  if (isEmptyParagraph(next)) return end
  // An empty bullet is only part of the form in a resume.
  const isForm =
    next.type.name === 'requirementList' ||
    isEntry(next) ||
    (next.type.name === 'bulletList' && ENTRY_NODE in doc.type.schema.nodes)
  if (!isForm || !isBlank(next) || !nodes.some((node) => node.type === next.type)) return at
  // A blank entry goes with its blank bullet.
  const bullets = isEntry(next) ? nodeAt(doc, end) : null
  return bullets?.type.name === 'bulletList' && isBlank(bullets) ? end + bullets.nodeSize : end
}

function insertBlocks(tr: Transaction, at: number, nodes: readonly ProseMirrorNode[]) {
  const size = blanksEnd(tr.doc, at, nodes) - at
  // In two steps: another suggestion waiting at this place then moves to after the new blocks.
  tr.insert(at, nodes)
  const end = at + nodes.reduce((sum, node) => sum + node.nodeSize, 0)
  if (size > 0) tr.delete(end, end + size)
}

function deleteBlock(tr: Transaction, pos: number, node: ProseMirrorNode) {
  let from = pos
  let to = pos + node.nodeSize
  const place = tr.doc.resolve(pos)
  if (isList(place.parent) && place.parent.childCount === 1) {
    // The last item takes its list with it.
    from = place.before()
    to = place.after()
  } else if (node.type.name === 'heading' && place.depth === 0) {
    const next = nodeAt(tr.doc, to)
    if (next && isEmptyParagraph(next)) to += next.nodeSize
  }
  if (from === 0 && to === tr.doc.content.size) {
    tr.replaceWith(from, to, tr.doc.type.schema.nodes.paragraph.create())
  } else {
    tr.delete(from, to)
  }
}

function replaceText(
  tr: Transaction,
  pos: number,
  before: ProseMirrorNode,
  after: readonly ProseMirrorNode[],
  words: WordChange[] | null,
) {
  if (!words) {
    tr.replaceWith(pos, pos + before.nodeSize, after)
    return
  }
  // Last first, so the earlier places stay right.
  for (const { from, to, content } of [...words].reverse()) {
    tr.replaceWith(pos + 1 + from, pos + 1 + to, content)
  }
}

/** All the changes in one transaction (one Ctrl+Z), from the end of the document to its start. */
function applySuggestions(state: EditorState, suggestions: readonly Suggestion[]): Transaction {
  const { tr } = state
  const lastFirst = [...suggestions].sort(
    (a, b) =>
      b.from - a.from || Number(!a.original) - Number(!b.original) || b.order - a.order,
  )
  for (const { from, original, nodes, words } of lastFirst) {
    if (!original) {
      insertBlocks(tr, tr.mapping.map(from, -1), nodes)
      continue
    }
    const pos = tr.mapping.map(from, 1)
    const node = nodeAt(tr.doc, pos)
    if (!node) continue
    if (nodes.length === 0) {
      deleteBlock(tr, pos, node)
    } else if (isListItem(node) && node.firstChild && nodes[0].firstChild) {
      // Only the item's own line: what is nested under it stays.
      if (nodes.length > 1) tr.insert(pos + node.nodeSize, nodes.slice(1))
      for (const [name, value] of Object.entries(nodes[0].attrs)) {
        if (value !== node.attrs[name]) tr.setNodeAttribute(pos, name, value)
      }
      // Compared here too: `words` is also null when only a tick, priority or status changes, and
      // then the text must keep its formatting and comments.
      const changes = wordChanges(node.firstChild, nodes[0].firstChild)
      replaceText(tr, pos + 1, node.firstChild, [nodes[0].firstChild], changes)
    } else {
      // A blank entry filled in with its bullets: the blank bullet below it has done its work.
      const end = pos + node.nodeSize
      if (isEntry(node) && nodes.length > 1) {
        tr.delete(end, blanksEnd(tr.doc, end, nodes.slice(1)))
      }
      replaceText(tr, pos, node, nodes, words)
    }
  }
  return tr
}

function decide(view: EditorView, accept: boolean, id?: string) {
  const value = suggestionsKey.getState(view.state)
  if (!value || value.writing || (accept && !view.editable)) return
  const chosen = value.suggestions.filter((suggestion) => id === undefined || suggestion.id === id)
  if (chosen.length === 0) return
  const tr = accept ? applySuggestions(view.state, chosen) : view.state.tr
  for (const suggestion of chosen) value.report(suggestion.id, accept ? 'accepted' : 'rejected')
  const meta: SuggestionsMeta = { type: 'remove', ids: new Set(chosen.map((item) => item.id)) }
  view.dispatch(tr.setMeta(suggestionsKey, meta))
}

// ── Drawing them ────────────────────────────────────────────────────────────

function added(view: EditorView, tag: 'span' | 'div', content: Fragment): HTMLElement {
  const element = document.createElement(tag)
  element.className = tag === 'span' ? 'edit-added' : 'edit-added-block'
  element.append(DOMSerializer.fromSchema(view.state.schema).serializeFragment(content))
  return element
}

/** The two buttons under something you decide on; `onDecide` gets true for the first. */
export function decisionButtons(labels: [string, string], onDecide: (yes: boolean) => void): HTMLElement {
  const buttons = document.createElement('div')
  buttons.className = 'edit-buttons'
  labels.forEach((label, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    // Keeps the caret where it was.
    button.addEventListener('mousedown', (event) => event.preventDefault())
    button.addEventListener('click', () => onDecide(index === 0))
    buttons.append(button)
  })
  return buttons
}

/** What comes in (if it isn't shown word by word), and the two buttons once it is all there. */
function controls(
  view: EditorView,
  id: string,
  nodes: readonly ProseMirrorNode[],
  writing: boolean,
): HTMLElement {
  const element = document.createElement('div')
  element.className = 'edit-controls'
  if (nodes.length) element.append(added(view, 'div', Fragment.from(nodes)))
  if (!writing) {
    element.append(decisionButtons(['Accept', 'Reject'], (accept) => decide(view, accept, id)))
  }
  return element
}

function decorate(
  doc: ProseMirrorNode,
  suggestions: readonly Suggestion[],
  writing: boolean,
): DecorationSet {
  const decorations: Decoration[] = []
  // The page keeps a drawn widget while its key is the same; its own clicks stay its own.
  const options = { stopEvent: () => true, ignoreSelection: true }

  for (const { id, order, from, to, original, nodes, words } of suggestions) {
    // Drawn anew as it grows.
    const key = writing ? `${id}:writing:${Fragment.from(nodes).size}` : id
    if (original) {
      // A list item that is reworded: only its own line, not what is nested under it.
      const line = nodes.length > 0 && isListItem(original) ? original.firstChild : null
      const pos = line ? from + 1 : from
      if (words) {
        words.forEach((change, index) => {
          const end = pos + 1 + change.to
          if (change.from < change.to) {
            decorations.push(Decoration.inline(pos + 1 + change.from, end, { class: 'edit-removed' }))
          }
          if (change.content.size) {
            decorations.push(
              Decoration.widget(end, (view) => added(view, 'span', change.content), {
                ...options,
                key: `${key}:${index}`,
              }),
            )
          }
        })
      } else {
        const size = (line ?? original).nodeSize
        decorations.push(Decoration.node(pos, pos + size, { class: 'edit-removed-block' }))
      }
    }
    const whole = words ? nodes.slice(1) : nodes
    decorations.push(
      Decoration.widget(to, (view) => controls(view, id, whole, writing), {
        ...options,
        key,
        // Beside its own block, before anything that is to be added after it.
        side: original ? -1 : order + 1,
      }),
    )
  }
  return DecorationSet.create(doc, decorations)
}

function suggestionsPlugin() {
  return new Plugin<SuggestionsState>({
    key: suggestionsKey,
    state: {
      init: () => ({
        suggestions: [],
        report: () => undefined,
        writing: false,
        decorations: DecorationSet.empty,
      }),
      apply(tr, value, oldState, newState) {
        const meta = tr.getMeta(suggestionsKey) as SuggestionsMeta | undefined
        if (meta?.type === 'show') {
          const { suggestions, report, writing } = meta
          const decorations = decorate(newState.doc, suggestions, writing)
          return { suggestions, report, writing, decorations }
        }
        if (value.suggestions.length === 0 || (!meta && !tr.docChanged)) return value

        let suggestions = value.suggestions
        if (meta) suggestions = suggestions.filter((suggestion) => !meta.ids.has(suggestion.id))
        if (tr.docChanged) {
          const moved = movedBy(tr, oldState.doc, newState.doc)
          const accepted = value.suggestions.filter(({ id }) => meta?.ids.has(id))
          suggestions = suggestions
            .map((suggestion) => follow(newState.doc, suggestion, moved, accepted))
            .filter((suggestion) => suggestion !== null)
        }
        const decorations = decorate(newState.doc, suggestions, value.writing)
        return { ...value, suggestions, decorations }
      },
    },
    props: { decorations: (state) => suggestionsKey.getState(state)?.decorations },
    view: () => ({
      update(view, previousState) {
        const before = suggestionsKey.getState(previousState)
        const now = suggestionsKey.getState(view.state)
        if (!before || !now || before.suggestions === now.suggestions) return
        const left = new Set(now.suggestions.map((suggestion) => suggestion.id))
        // Decided ones were reported already; any other that is gone was overtaken by an edit.
        for (const { id } of before.suggestions) if (!left.has(id)) before.report(id, 'outdated')
      },
    }),
  })
}

export const EditSuggestions = Extension.create({
  name: 'editSuggestions',
  addProseMirrorPlugins: () => [suggestionsPlugin()],
})

// ── For the assistant and the review bar ────────────────────────────────────

/** Marks the changes in the document, in place of any still waiting there. */
function showEdits(
  editor: Editor,
  edits: readonly ProposedEdit[],
  report: Report,
  writing = false,
): void {
  const { state, view } = editor
  const before = suggestionsKey.getState(state)
  const shown = new Set(edits.map((edit) => edit.id))
  for (const { id } of before?.suggestions ?? []) {
    if (!shown.has(id)) before?.report(id, 'replaced')
  }

  const suggestions: Suggestion[] = []
  edits.forEach((edit, order) => {
    const suggestion = toSuggestion(state.doc, edit, order)
    // Word by word, all that is still to be written would look removed.
    if (suggestion) suggestions.push(writing ? { ...suggestion, words: null } : suggestion)
    else report(edit.id, 'outdated')
  })
  const meta: SuggestionsMeta = { type: 'show', suggestions, report, writing }
  view.dispatch(state.tr.setMeta(suggestionsKey, meta))
}

/** Shows the changes written so far; `showEdits` takes over once they are complete. */
function showWriting(editor: Editor, edits: readonly ProposedEdit[]): void {
  const written = edits.filter(({ action, text }) => action === 'delete' || text)
  keepEndInView(
    () => [...editor.view.dom.querySelectorAll('.edit-controls')].at(-1),
    () => showEdits(editor, written, () => undefined, true),
  )
}

/** Takes back what `showWriting` shows. */
function clearWriting(editor: Editor): void {
  if (suggestionsKey.getState(editor.state)?.writing) showEdits(editor, [], () => undefined)
}

/** The changes you can decide on now. */
function waiting(state: EditorState): readonly Suggestion[] {
  const value = suggestionsKey.getState(state)
  return value && !value.writing ? value.suggestions : []
}

export function waitingEdits(state: EditorState): number {
  return waiting(state).length
}

function isWaiting(editor: Editor, id: string): boolean {
  return waiting(editor.state).some((suggestion) => suggestion.id === id)
}

export function decideAll(editor: Editor, accept: boolean): void {
  decide(editor.view, accept)
}

export function scrollToEdits(editor: Editor): void {
  editor.view.dom.querySelector('.edit-controls')?.scrollIntoView({ block: 'center', behavior: 'smooth' })
}

/** What the assistant panel uses, handed over by the open editor (assistant/editor-bridge.ts). */
export const editReview = {
  show: showEdits,
  isWaiting,
  decideAll,
  scrollTo: scrollToEdits,
  showWriting,
  clearWriting,
}
export type EditReview = typeof editReview

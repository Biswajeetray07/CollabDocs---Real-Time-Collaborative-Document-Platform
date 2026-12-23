import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { Editor, JSONContent } from '@tiptap/react'
import type { DocumentType } from '@/features/documents/types'
// Types only: the board and the page layout load this file too, without the text editor.
import type { DraftOutcome, DraftPreview, EditorDrafts } from '@/features/editor/draft-preview'
import type { EditOutcome, EditReview, ProposedEdit } from '@/features/editor/edit-suggestions'
import { CITATION_NODE, citeText, readCites } from '@/features/paper/cites'
import { EQUATION_NODE, isMath } from '@/features/paper/math'
import type { StructureChange } from '@/features/paper/structure'
import { requirementLabel } from '@/features/prd/requirements'
import { ENTRY_NODE, entryLine } from '@/features/resume/entries'
import type { RoadmapProposal } from '@/features/roadmap/proposal'
import { markdownToHtml } from './markdown'
import { formulaText, inlineText } from './plain-text'
import type { AnswerEdit, AssistantInput, CapturedBlock, ReplaceTarget } from './types'

/*
 * Connects the assistant panel (mounted by the workspace layout) with the editor or board of the
 * open document (mounted by the document page): the panel reads the document and the selection
 * from it, and puts answers into it. One document is open at a time.
 */

interface EditorRegistration {
  type: 'DOCUMENT'
  /** Every type with text has this editor: a blank document, a PRD… */
  documentType: DocumentType
  documentId: string
  editor: Editor
  /** Marks proposed changes in the text for review. */
  review: EditReview
  /** Shows text for the document while it is written, and puts it in. */
  drafts: EditorDrafts
  canEdit: boolean
}

interface BoardRegistration {
  type: 'ROADMAP'
  documentId: string
  /** The board as text, as it is now. */
  getText: () => string
  /** Adds drafted topics; false if the topic they belong under is gone. */
  add: (proposal: RoadmapProposal) => boolean
  canEdit: boolean
}

type Registration = EditorRegistration | BoardRegistration

/** What the panel shows about the open document. */
export interface ActiveDocument {
  documentId: string
  type: DocumentType
  canEdit: boolean
  hasSelection: boolean
}

/** Longest document text sent (the backend accepts 300k; the AI service shows ~120k). */
const MAX_TEXT = 300_000
const MAX_SELECTION = 8_000
const BEFORE_CURSOR = 4_000
const MAX_BLOCKS = 50_000
const EXCERPT = 160

let current: Registration | null = null
let snapshot: ActiveDocument | null = null
const listeners = new Set<() => void>()

/** Plain text, with citations and formulas as the assistant reads and writes them. */
function textIn(doc: ProseMirrorNode, from: number, to: number): string {
  return doc.textBetween(from, to, '\n\n', (leaf) => {
    if (leaf.type.name === CITATION_NODE) return citeText(readCites(leaf.attrs.cites))
    return isMath(leaf.type.name) ? formulaText(leaf.type.name, leaf.attrs) : ' '
  })
}

/** An answer as HTML for this document: a resume has entries, others only headings. */
const answerHtml = (editor: Editor, markdown: string) =>
  markdownToHtml(markdown, { entries: ENTRY_NODE in editor.schema.nodes })

/** Whether the selection goes over the edge of an entry: replaced, its dates and so on would go. */
function cutsEntry(doc: ProseMirrorNode, from: number, to: number): boolean {
  let cuts = false
  if (!doc.resolve(from).sameParent(doc.resolve(to))) {
    doc.nodesBetween(from, to, (node) => {
      if (node.type.name === ENTRY_NODE) cuts = true
    })
  }
  return cuts
}

function selectedText(editor: Editor): string {
  const { from, to, empty } = editor.state.selection
  return empty ? '' : textIn(editor.state.doc, from, to)
}

function update() {
  const next = current && {
    documentId: current.documentId,
    type: current.type === 'DOCUMENT' ? current.documentType : current.type,
    canEdit: current.canEdit,
    hasSelection: current.type === 'DOCUMENT' && selectedText(current.editor).trim().length > 0,
  }
  if (
    next?.documentId === snapshot?.documentId &&
    next?.canEdit === snapshot?.canEdit &&
    next?.hasSelection === snapshot?.hasSelection
  ) {
    return
  }
  snapshot = next
  for (const listener of listeners) listener()
}

/** Answers waiting to fill documents the assistant just created, by document id. */
const newDocumentContent = new Map<string, string>()

/** The answer goes into the document once its editor is open and synced (and still empty). */
export function fillWhenOpened(documentId: string, markdown: string): void {
  newDocumentContent.set(documentId, markdown)
}

/** Called by the live roadmap board; returns the function that disconnects it. */
export function registerAssistantBoard(board: Omit<BoardRegistration, 'type'>): () => void {
  const registration: Registration = { type: 'ROADMAP', ...board }
  current = registration
  update()
  return () => {
    if (current === registration) {
      current = null
      update()
    }
  }
}

/** Editors you have put the cursor in; in others it is only at the start because nothing moved it. */
const withCursor = new WeakSet<Editor>()

/** Called by the live editor; returns the function that disconnects it. */
export function registerAssistantEditor(editor: Omit<EditorRegistration, 'type'>): () => void {
  const registration: EditorRegistration = { type: 'DOCUMENT', ...editor }
  current = registration
  const noteCursor = () => void withCursor.add(registration.editor)
  registration.editor.on('focus', noteCursor)
  registration.editor.on('selectionUpdate', update)
  update()

  // canEdit is only true once the editor holds the synced shared document.
  const waiting = newDocumentContent.get(registration.documentId)
  if (waiting !== undefined && registration.canEdit) {
    newDocumentContent.delete(registration.documentId)
    if (registration.editor.isEmpty) {
      const html = answerHtml(registration.editor, waiting)
      registration.editor.chain().setContent(html).focus('start').run()
    }
  }
  return () => {
    registration.editor.off('focus', noteCursor)
    registration.editor.off('selectionUpdate', update)
    if (current === registration) {
      current = null
      update()
    }
  }
}

/*
 * "Ask AI" beside selected text (comment-affordances.tsx): the panel shows the selection's cards
 * and focuses its input. An ask made before the panel was first loaded is kept for it.
 */
let askPending = false
const askListeners = new Set<() => void>()

export function askAboutSelection(): void {
  askPending = true
  for (const listener of askListeners) listener()
}

export function onAskAboutSelection(handle: () => void): () => void {
  const listener = () => {
    askPending = false
    handle()
  }
  askListeners.add(listener)
  if (askPending) listener()
  return () => askListeners.delete(listener)
}

export function subscribeActiveDocument(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getActiveDocument(): ActiveDocument | null {
  return snapshot
}

export type CapturedDocument = Required<
  Pick<AssistantInput, 'document' | 'replaceTarget' | 'blocks' | 'source'>
>

/** The open document as it is now, for a request, plus what an answer may change in it. */
export function captureDocument(title: string): CapturedDocument | null {
  if (!current) return null
  if (current.type === 'ROADMAP') {
    const { documentId, type, canEdit } = current
    const text = current.getText().slice(0, MAX_TEXT)
    return {
      document: { id: documentId, title: title.slice(0, 200), type, text, canEdit },
      replaceTarget: null,
      blocks: [],
      source: null,
    }
  }
  const { editor, documentId, documentType: type, canEdit } = current
  const { from, to } = editor.state.selection
  const selection = selectedText(editor).slice(0, MAX_SELECTION)
  const read = readDocument(editor.state.doc)
  const text = read.text.slice(0, MAX_TEXT)
  const lineCount = text.split('\n').length
  const lines = read.lines.filter((line) => line < lineCount).slice(0, MAX_BLOCKS)

  return {
    blocks: canEdit ? read.blocks.slice(0, lines.length) : [],
    source: editor.state.doc,
    document: {
      id: documentId,
      title: title.slice(0, 200),
      type,
      text,
      blocks: canEdit ? lines : undefined,
      selection: selection.trim() ? selection : undefined,
      beforeCursor: textIn(editor.state.doc, 0, from).slice(-BEFORE_CURSOR),
      canEdit,
    },
    replaceTarget:
      selection.trim() && !cutsEntry(editor.state.doc, from, to)
        ? { documentId, from, to, text: selectedText(editor) }
        : null,
  }
}

export type EditResult = 'done' | 'closed' | 'read-only' | 'changed' | 'topic-gone'

/** Adds the topics the assistant drafted to the roadmap they were drafted for. */
export function addToBoard(documentId: string, proposal: RoadmapProposal): EditResult {
  if (current?.type !== 'ROADMAP' || current.documentId !== documentId) return 'closed'
  if (!current.canEdit) return 'read-only'
  return current.add(proposal) ? 'done' : 'topic-gone'
}

function editable(documentId: string): EditorRegistration | 'closed' | 'read-only' {
  if (current?.type !== 'DOCUMENT' || current.documentId !== documentId) return 'closed'
  if (!current.canEdit) return 'read-only'
  return current
}

/**
 * Where an answer goes: the text that was selected when the question was asked, if it is still
 * there; without one the cursor (after the selection), or the end if you never put it anywhere.
 */
function placeIn({ state }: Editor, replace: ReplaceTarget | null, hasCursor: boolean) {
  const { doc, selection } = state
  if (replace) {
    const { from, to, text } = replace
    return to <= doc.content.size && textIn(doc, from, to) === text ? { from, to } : null
  }
  let at = doc.content.size
  if (hasCursor) {
    const { $to } = selection
    const { type, content } = $to.parent
    // At the end of a heading, the text goes below it.
    const isBelow = type.name === 'heading' && content.size > 0 && $to.parentOffset === content.size
    at = isBelow ? $to.after() : $to.pos
  } else if (doc.lastChild?.type.name === 'paragraph' && doc.lastChild.content.size === 0) {
    // In the empty line at the end.
    at -= 1
  }
  return { from: at, to: at }
}

/** Puts an answer into the document, at the cursor or in place of the selected text. */
export function insertAnswer(
  documentId: string,
  markdown: string,
  replace: ReplaceTarget | null = null,
): EditResult {
  const target = editable(documentId)
  if (typeof target === 'string') return target
  const { editor, drafts } = target
  const place = placeIn(editor, replace, withCursor.has(editor))
  if (!place) return 'changed'
  drafts.insert(editor, place, markdown)
  return 'done'
}

/** Shows an answer where it will go while it is written; null if it can't go in there now. */
export function startDraft(
  documentId: string,
  replace: ReplaceTarget | null,
  onEnd: (outcome: DraftOutcome) => void,
): DraftPreview | null {
  const target = editable(documentId)
  if (typeof target === 'string') return null
  const { editor, drafts } = target
  const place = placeIn(editor, replace, withCursor.has(editor))
  return place && drafts.show(editor, place, onEnd)
}

/** Shows changes in the document while they are written: you can decide once they are complete. */
export function showWriting(documentId: string, edits: readonly ProposedEdit[]): void {
  const target = editable(documentId)
  if (typeof target !== 'string') target.review.showWriting(target.editor, edits)
}

export function clearWriting(documentId: string): void {
  if (current?.type === 'DOCUMENT' && current.documentId === documentId) {
    current.review.clearWriting(current.editor)
  }
}

/** Marks the changes still undecided in the document they are for, and scrolls to the first. */
export function showInDocument(
  documentId: string,
  edits: readonly AnswerEdit[],
  report: (id: string, outcome: EditOutcome) => void,
): EditResult {
  const target = editable(documentId)
  if (typeof target === 'string') return target
  const { editor, review } = target
  const pending = edits.filter((edit) => edit.state === 'pending')
  if (!pending.every((edit) => review.isWaiting(editor, edit.id))) review.show(editor, pending, report)
  // Once the page has drawn them.
  requestAnimationFrame(() => {
    if (!editor.isDestroyed) review.scrollTo(editor)
  })
  return 'done'
}

/** Accepts or rejects every change marked in the document. */
export function decideInDocument(documentId: string, accept: boolean): EditResult {
  const target = editable(documentId)
  if (typeof target === 'string') return target
  target.review.decideAll(target.editor, accept)
  return 'done'
}

/** Whether answers can go into this document now. */
export function canWriteTo(documentId: string): EditResult {
  const target = editable(documentId)
  return typeof target === 'string' ? target : 'done'
}

/**
 * Makes changes worked out for the text as it was when the question was asked (`source`), in one
 * step (one Ctrl+Z). A place where the text or the block beside it changed since then is left as
 * it is ('partly').
 */
export function applyChanges(
  documentId: string,
  { source: asked, changes }: { source: ProseMirrorNode; changes: StructureChange[] },
): EditResult | 'partly' {
  const target = editable(documentId)
  if (typeof target === 'string') return target
  const { state, view } = target.editor
  const { doc, tr } = state
  const { schema } = doc.type
  // Read anew: blocks of an editor that was closed since never equal those of this one.
  const source = schema.nodeFromJSON(asked.toJSON())

  // How many blocks at the start and at the end are still those the assistant saw.
  const most = Math.min(source.childCount, doc.childCount)
  let first = 0
  while (first < most && source.child(first).eq(doc.child(first))) first += 1
  const shift = doc.childCount - source.childCount
  let last = source.childCount
  while (last > first && last + shift > first && source.child(last - 1).eq(doc.child(last - 1 + shift))) {
    last -= 1
  }
  const isSame = first === source.childCount && shift === 0

  const positions: number[] = []
  doc.forEach((_node, pos) => positions.push(pos))
  positions.push(doc.content.size)

  let skipped = 0
  // Last first, so the earlier places stay right.
  for (const { from, to, nodes } of [...changes].reverse()) {
    let moved: number
    if (isSame || to < first) moved = 0
    else if (from > last) moved = shift
    else {
      skipped += 1
      continue
    }
    const blocks = nodes.map((node) => schema.nodeFromJSON(node))
    tr.replaceWith(positions[from + moved], positions[to + moved], blocks)
  }
  if (skipped === changes.length && skipped > 0) return 'changed'
  view.dispatch(tr)
  return skipped > 0 ? 'partly' : 'done'
}

const isList = (node: ProseMirrorNode) =>
  ['bulletList', 'orderedList', 'taskList', 'requirementList'].includes(node.type.name)

const lineCountOf = (node: ProseMirrorNode) => blockText(node.toJSON(), '').split('\n').length

/**
 * The document as plain text with light Markdown, so the model sees its structure, and its
 * blocks with the line each starts on. Every list item is a block of its own; empty lines are
 * left out.
 */
function readDocument(doc: ProseMirrorNode): {
  text: string
  lines: number[]
  blocks: CapturedBlock[]
} {
  const texts: string[] = []
  const lines: number[] = []
  const blocks: CapturedBlock[] = []

  function add(node: ProseMirrorNode, pos: number, line: number) {
    const json = node.toJSON() as JSONContent
    lines.push(line)
    // An equation has no text of its own.
    const text = node.type.name === EQUATION_NODE ? String(node.attrs.latex) : node.textContent
    blocks.push({ pos, json, excerpt: text.slice(0, EXCERPT) })
  }

  function addItems(list: ProseMirrorNode, listPos: number, firstLine: number) {
    let line = firstLine
    list.forEach((item, offset) => {
      const itemPos = listPos + 1 + offset
      add(item, itemPos, line)
      item.forEach((child, childOffset) => {
        if (isList(child)) addItems(child, itemPos + 1 + childOffset, line)
        line += lineCountOf(child)
      })
    })
  }

  let line = 0
  doc.forEach((node, pos) => {
    const text = blockText(node.toJSON(), '')
    if (!text) return
    if (isList(node)) addItems(node, pos, line)
    else add(node, pos, line)
    texts.push(text)
    // The blank line between blocks.
    line += text.split('\n').length + 1
  })
  return { text: texts.join('\n\n'), lines, blocks }
}

function blockText(node: JSONContent, indent: string): string {
  const children = node.content ?? []
  switch (node.type) {
    case 'heading':
      return `${'#'.repeat(Number(node.attrs?.level) || 1)} ${inlineText(node)}`
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
    case 'requirementList':
      return children
        .map((item, index) => {
          let marker = '-'
          if (node.type === 'orderedList') marker = `${index + 1}.`
          if (node.type === 'taskList') marker = `- [${item.attrs?.checked ? 'x' : ' '}]`
          if (node.type === 'requirementList') marker = `- ${requirementLabel(item.attrs)}`
          const [first, ...rest] = item.content ?? []
          const lines = [`${indent}${marker} ${first ? blockText(first, '') : ''}`]
          for (const child of rest) lines.push(blockText(child, `${indent}  `))
          return lines.join('\n')
        })
        .join('\n')
    case 'blockquote':
      return children
        .map((child) => blockText(child, ''))
        .join('\n\n')
        .split('\n')
        .map((line) => `> ${line}`)
        .join('\n')
    case 'codeBlock':
      return `\`\`\`\n${inlineText(node)}\n\`\`\``
    case 'table':
      return tableText(children)
    case 'horizontalRule':
      return '---'
    case 'tableCaption':
      return `${indent}Table: ${inlineText(node)}`
    case ENTRY_NODE:
      return entryLine(inlineText(node), node.attrs)
    case 'paragraph':
      return `${indent}${inlineText(node)}`
    default:
      return children.length ? children.map((child) => blockText(child, indent)).join('\n') : inlineText(node)
  }
}

/** A Markdown table; ai-service/app/prosemirror.py writes stored ones the same way. */
function tableText(rows: JSONContent[]): string {
  const line = (cells: string[]) => `| ${cells.join(' | ')} |`
  const lines = rows.map((row) => line((row.content ?? []).map(cellText)))
  lines.splice(1, 0, line((rows[0]?.content ?? []).map(() => '---')))
  return lines.join('\n')
}

function cellText(cell: JSONContent): string {
  const text = (cell.content ?? []).map((child) => blockText(child, '')).join(' ')
  return text.replace(/\s+/g, ' ').trim().replaceAll('|', '\\|')
}

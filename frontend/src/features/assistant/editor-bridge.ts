import type { Editor, JSONContent } from '@tiptap/react'
import { markdownToHtml } from './markdown'
import type { DocumentContext, ReplaceTarget } from './types'

/*
 * Connects the assistant panel (mounted by the workspace layout) with the editor of the open
 * document (mounted by the document page): the panel reads the document and the selection from
 * it, and puts answers into it. One document is open at a time.
 */

interface Registration {
  documentId: string
  editor: Editor
  canEdit: boolean
}

/** What the panel shows about the open document. */
export interface ActiveDocument {
  documentId: string
  canEdit: boolean
  hasSelection: boolean
}

/** Longest document text sent (the backend accepts 300k; the AI service shows ~120k). */
const MAX_TEXT = 300_000
const MAX_SELECTION = 8_000
const BEFORE_CURSOR = 4_000

let current: Registration | null = null
let snapshot: ActiveDocument | null = null
const listeners = new Set<() => void>()

function selectedText(editor: Editor): string {
  const { from, to, empty } = editor.state.selection
  return empty ? '' : editor.state.doc.textBetween(from, to, '\n\n', ' ')
}

function update() {
  const next = current && {
    documentId: current.documentId,
    canEdit: current.canEdit,
    hasSelection: selectedText(current.editor).trim().length > 0,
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

/** Called by the live editor; returns the function that disconnects it. */
export function registerAssistantEditor(registration: Registration): () => void {
  current = registration
  registration.editor.on('selectionUpdate', update)
  update()

  // canEdit is only true once the editor holds the synced shared document.
  const waiting = newDocumentContent.get(registration.documentId)
  if (waiting !== undefined && registration.canEdit) {
    newDocumentContent.delete(registration.documentId)
    if (registration.editor.isEmpty) {
      registration.editor.chain().setContent(markdownToHtml(waiting)).focus('start').run()
    }
  }
  return () => {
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

/** The open document as it is now, for a request, plus the selection an answer may replace. */
export function captureDocument(
  title: string,
): { document: DocumentContext; replaceTarget: ReplaceTarget | null } | null {
  if (!current) return null
  const { editor, documentId, canEdit } = current
  const { from, to } = editor.state.selection
  const selection = selectedText(editor).slice(0, MAX_SELECTION)

  return {
    document: {
      id: documentId,
      title: title.slice(0, 200),
      text: documentText(editor.getJSON()).slice(0, MAX_TEXT),
      selection: selection.trim() ? selection : undefined,
      beforeCursor: editor.state.doc.textBetween(0, from, '\n\n', ' ').slice(-BEFORE_CURSOR),
      canEdit,
    },
    replaceTarget: selection.trim() ? { documentId, from, to, text: selectedText(editor) } : null,
  }
}

export type EditResult = 'done' | 'closed' | 'read-only' | 'changed'

function editable(documentId: string): Registration | 'closed' | 'read-only' {
  if (!current || current.documentId !== documentId) return 'closed'
  if (!current.canEdit) return 'read-only'
  return current
}

/** Puts the answer at the cursor (after the selection, if there is one). */
export function insertAnswer(documentId: string, markdown: string): EditResult {
  const target = editable(documentId)
  if (typeof target === 'string') return target
  const at = target.editor.state.selection.to
  target.editor.chain().focus().insertContentAt(at, markdownToHtml(markdown)).run()
  return 'done'
}

/** Replaces the text that was selected when the question was asked, if it is still there. */
export function replaceSelection(replace: ReplaceTarget, markdown: string): EditResult {
  const target = editable(replace.documentId)
  if (typeof target === 'string') return target
  const { doc } = target.editor.state
  if (
    replace.to > doc.content.size ||
    doc.textBetween(replace.from, replace.to, '\n\n', ' ') !== replace.text
  ) {
    return 'changed'
  }
  target.editor
    .chain()
    .focus()
    .insertContentAt({ from: replace.from, to: replace.to }, markdownToHtml(markdown))
    .run()
  return 'done'
}

/** The document as plain text with light Markdown, so the model sees its structure. */
export function documentText(root: JSONContent): string {
  return (root.content ?? []).map((node) => blockText(node, '')).filter(Boolean).join('\n\n')
}

function blockText(node: JSONContent, indent: string): string {
  const children = node.content ?? []
  switch (node.type) {
    case 'heading':
      return `${'#'.repeat(Number(node.attrs?.level) || 1)} ${inlineText(node)}`
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return children
        .map((item, index) => {
          const marker =
            node.type === 'orderedList'
              ? `${index + 1}.`
              : node.type === 'taskList'
                ? `- [${item.attrs?.checked ? 'x' : ' '}]`
                : '-'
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
    case 'horizontalRule':
      return '---'
    case 'paragraph':
      return `${indent}${inlineText(node)}`
    default:
      return children.length ? children.map((child) => blockText(child, indent)).join('\n') : inlineText(node)
  }
}

function inlineText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  return (node.content ?? []).map(inlineText).join('')
}

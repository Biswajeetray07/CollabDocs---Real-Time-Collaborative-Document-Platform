import { DOMSerializer, Fragment, type Node as ProseMirrorNode, type Slice } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { Extension, type Editor, type JSONContent } from '@tiptap/react'
import { decisionButtons, movedBy, parseBlocks } from './edit-suggestions'
import { keepEndInView } from './keep-end-in-view'

/*
 * Text the assistant writes for the document, shown where it will go while it is being written,
 * then with "Keep" and "Discard". Like suggested changes it is a decoration: only you see it, and
 * nothing is saved or sent to the others until you keep it, in one step (one Ctrl+Z).
 */

/** 'closed': it left the document undecided (another draft, the text it replaces changed…). */
export type DraftOutcome = 'kept' | 'discarded' | 'closed'

export interface DraftPreview {
  /** Shows the text as it is by now. */
  write: (markdown: string) => void
  /** It is all there: you can decide. */
  finish: () => void
  /** False if it cannot go in now. */
  decide: (keep: boolean) => boolean
  scrollTo: () => void
  close: () => void
}

interface Draft {
  from: number
  to: number
  /** What it takes the place of; null: it goes in at a place in the text. */
  replaced: Slice | null
  element: HTMLElement
  end: (outcome: DraftOutcome) => void
}

interface DraftState {
  draft: Draft | null
  decorations: DecorationSet
}

const draftKey = new PluginKey<DraftState>('assistant-draft')
const NO_DRAFT: DraftState = { draft: null, decorations: DecorationSet.empty }
/** The drawn text is updated by hand, more often than the page needs to be drawn. */
const DRAW_EVERY_MS = 80

// The same object each time, so the page keeps the element it has.
const widgetOptions = { side: 1, stopEvent: () => true, ignoreSelection: true }

function stateOf(doc: ProseMirrorNode, draft: Draft | null): DraftState {
  if (!draft) return NO_DRAFT
  const { from, to, replaced, element } = draft
  const decorations = [Decoration.widget(to, element, widgetOptions)]
  if (replaced) decorations.push(Decoration.inline(from, to, { class: 'edit-removed' }))
  return { draft, decorations: DecorationSet.create(doc, decorations) }
}

/** The draft at its new place, or null once the text it replaces was changed. */
function follow(
  doc: ProseMirrorNode,
  draft: Draft,
  { place }: ReturnType<typeof movedBy>,
): Draft | null {
  if (!draft.replaced) {
    const at = place(draft.to, false) ?? Math.min(draft.to, doc.content.size)
    return { ...draft, from: at, to: at }
  }
  const from = place(draft.from, false)
  const to = place(draft.to, true)
  if (from === null || to === null || from >= to) return null
  return doc.slice(from, to).eq(draft.replaced) ? { ...draft, from, to } : null
}

function draftPlugin() {
  return new Plugin<DraftState>({
    key: draftKey,
    state: {
      init: () => NO_DRAFT,
      apply(tr, value, oldState, newState) {
        const meta = tr.getMeta(draftKey) as { draft: Draft | null } | undefined
        if (meta) return stateOf(newState.doc, meta.draft)
        if (!value.draft || !tr.docChanged) return value
        const moved = movedBy(tr, oldState.doc, newState.doc)
        return stateOf(newState.doc, follow(newState.doc, value.draft, moved))
      },
    },
    props: { decorations: (state) => draftKey.getState(state)?.decorations },
    view: () => ({
      update(view, previousState) {
        const before = draftKey.getState(previousState)?.draft
        const now = draftKey.getState(view.state)?.draft
        // One you decided on has ended already.
        if (before && before.element !== now?.element) before.end('closed')
      },
    }),
  })
}

export const DraftPreviews = Extension.create({
  name: 'draftPreviews',
  addProseMirrorPlugins: () => [draftPlugin()],
})

interface Place {
  from: number
  to: number
}

/**
 * What the assistant wrote, for this place: a single paragraph joins the line there (after a space,
 * if there is none), anything more is blocks of its own.
 */
function contentFor(
  { schema, state: { doc } }: Editor,
  { from, to }: Place,
  markdown: string,
): { inline: boolean; content: Fragment } {
  const nodes = parseBlocks(schema, markdown)
  const { parent, parentOffset } = doc.resolve(to)
  if (nodes.length !== 1 || nodes[0].type.name !== 'paragraph' || !parent.isTextblock) {
    return { inline: false, content: Fragment.from(nodes) }
  }
  const before = parent.textBetween(Math.max(0, parentOffset - 1), parentOffset)
  const space = from === to && /\S/.test(before) ? Fragment.from(schema.text(' ')) : Fragment.empty
  return { inline: true, content: space.append(nodes[0].content) }
}

/** Puts what the assistant wrote into the text, in one step. */
function insertMarkdown(editor: Editor, place: Place, markdown: string): void {
  // As nodes: of HTML that is only words, the editor would insert the escaped source (&quot;).
  const nodes = contentFor(editor, place, markdown).content.content
  editor
    .chain()
    .focus()
    .insertContentAt(
      { from: place.from, to: place.to },
      nodes.map((node) => node.toJSON() as JSONContent),
    )
    .run()
}

/**
 * Starts a draft at a place in the text, or in place of a part of it. One at a time: an earlier one
 * still waiting is closed. `onEnd` is told once what became of it.
 */
function showDraft(
  editor: Editor,
  { from, to }: Place,
  onEnd: (outcome: DraftOutcome) => void,
): DraftPreview {
  const element = document.createElement('div')
  element.className = 'edit-draft'
  const text = document.createElement('div')
  text.className = 'edit-draft-text'
  // A blinking bar at the end of the text, until the buttons take its place.
  const bar = document.createElement('span')
  bar.className = 'edit-draft-bar'
  element.append(text, bar)

  let markdown = ''
  let timer: number | undefined
  let ended = false

  const leave = () => end('closed')
  function end(outcome: DraftOutcome) {
    if (ended) return
    ended = true
    window.clearTimeout(timer)
    editor.off('destroy', leave)
    onEnd(outcome)
  }

  const set = (draft: Draft | null) =>
    editor.view.dispatch(editor.state.tr.setMeta(draftKey, { draft }))
  const current = () => {
    const draft = draftKey.getState(editor.state)?.draft
    return !ended && draft?.element === element ? draft : null
  }

  function draw() {
    timer = undefined
    const draft = current()
    if (!draft) return
    const { inline, content } = contentFor(editor, draft, markdown)
    keepEndInView(
      () => element.lastElementChild,
      () => {
        element.classList.toggle('is-inline', inline)
        text.replaceChildren(DOMSerializer.fromSchema(editor.schema).serializeFragment(content))
      },
    )
  }

  function keep(): boolean {
    const draft = current()
    if (!draft || !editor.isEditable) return false
    end('kept')
    set(null)
    insertMarkdown(editor, draft, markdown)
    return true
  }

  function remove(outcome: DraftOutcome) {
    const isShown = current() !== null
    end(outcome)
    if (isShown && !editor.isDestroyed) set(null)
  }

  function decide(yes: boolean): boolean {
    if (yes) return keep()
    remove('discarded')
    return true
  }

  editor.on('destroy', leave)
  const replaced = from < to ? editor.state.doc.slice(from, to) : null
  keepEndInView(
    () => (element.isConnected ? bar : null),
    () => set({ from, to, replaced, element, end }),
  )

  return {
    write(value) {
      if (ended) return
      markdown = value.trimEnd()
      timer ??= window.setTimeout(draw, DRAW_EVERY_MS)
    },
    finish() {
      if (ended) return
      if (!markdown) {
        remove('closed')
        return
      }
      window.clearTimeout(timer)
      draw()
      bar.replaceWith(decisionButtons(['Keep', 'Discard'], decide))
      element.lastElementChild?.scrollIntoView({ block: 'nearest' })
    },
    decide,
    scrollTo: () => element.scrollIntoView({ block: 'center', behavior: 'smooth' }),
    close: () => remove('closed'),
  }
}

/** What the assistant panel uses, handed over by the open editor (assistant/editor-bridge.ts). */
export const editorDrafts = { show: showDraft, insert: insertMarkdown }
export type EditorDrafts = typeof editorDrafts

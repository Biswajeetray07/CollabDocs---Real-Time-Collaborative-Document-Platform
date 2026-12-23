import { TextSelection, type Transaction } from '@tiptap/pm/state'
import type { Decoration } from '@tiptap/pm/view'
import { mergeAttributes, Node, type Editor } from '@tiptap/react'
import {
  ENTRY_FIELDS,
  ENTRY_NODE,
  readEntry,
  type EntryField,
  type EntryHints,
} from '@/features/resume/entries'
import { addEntry, deleteEntry, entryAt, moveEntry } from '@/features/resume/entry-changes'
import { outside } from './requirement-list'

/*
 * A job, degree or project in a resume (features/resume/entries.ts): its title is ordinary text,
 * its organisation, place and dates are fields beside it. All of it is part of the shared text,
 * so it is edited live, saved in versions and exported like the rest.
 */

const FIELD_LABELS: Record<EntryField, string> = {
  organisation: 'Organisation',
  place: 'Place',
  dates: 'Dates',
}
const MAX_FIELD_LENGTH = 200

/** The hints section-hints.ts puts on an entry, if it does. */
const hintsIn = (decorations: readonly Decoration[]) =>
  decorations.find(({ spec }) => spec.entryHints)?.spec.entryHints as EntryHints | undefined

/** Makes the change and puts the cursor back in the text. */
function change(editor: Editor, tr: Transaction | null) {
  if (!tr || !editor.isEditable) return
  editor.view.dispatch(tr)
  editor.view.focus()
}

/** The toolbar's button. */
export function addResumeEntry(editor: Editor): void {
  change(editor, addEntry(editor.state))
}

/** Moves the entry the cursor is in. In one that is first or last already, the key does nothing. */
function moveCurrent(editor: Editor, by: -1 | 1): boolean {
  const { state } = editor
  const index = entryAt(state.doc, state.selection.$from.index(0))
  if (index === null) return false
  change(editor, moveEntry(state, index, by))
  return true
}

/** From the last field on to the first bullet below the entry; adds one if there is none. */
function goToBullets(editor: Editor, pos: number) {
  const { doc, tr, schema } = editor.state
  const { bulletList, listItem, paragraph } = schema.nodes
  const below = pos + (doc.nodeAt(pos)?.nodeSize ?? 0)
  if (doc.nodeAt(below)?.type !== bulletList) {
    tr.insert(below, bulletList.create(null, listItem.create(null, paragraph.create())))
  }
  // Inside the list, its first item and that one's paragraph.
  change(editor, tr.setSelection(TextSelection.create(tr.doc, below + 3)).scrollIntoView())
}

export const ResumeEntry = Node.create({
  name: ENTRY_NODE,
  group: 'block',
  content: 'text*',
  // Joined with the text around it, it would lose its fields.
  isolating: true,
  defining: true,

  addAttributes() {
    return Object.fromEntries(
      ENTRY_FIELDS.map((field) => [
        field,
        {
          default: '',
          keepOnSplit: false,
          parseHTML: (element: HTMLElement) => element.dataset[field] ?? '',
          renderHTML: (attrs: Record<string, unknown>) => ({
            [`data-${field}`]: readEntry(attrs)[field],
          }),
        },
      ]),
    )
  },

  parseHTML() {
    return [{ tag: `div[data-type="${this.name}"]`, contentElement: '.entry-title' }]
  },

  // Printed and copied; on screen it is drawn by the node view below.
  renderHTML({ node, HTMLAttributes }) {
    const fields = readEntry(node.attrs)
    return [
      'div',
      mergeAttributes(HTMLAttributes, { 'data-type': this.name }),
      ['div', { class: 'entry-title' }, 0],
      ...ENTRY_FIELDS.map((field) => ['span', { class: `entry-${field}` }, fields[field]] as const),
    ]
  },

  /** Copied as plain text, into a job portal's form say, the company and dates come along. */
  renderText(props) {
    const { node, pos } = props
    const { range } = props as typeof props & { range?: { from: number; to: number } }
    const start = pos + 1
    const end = start + node.content.size
    // Copying from the title alone gives what was selected.
    if (range && range.from >= start && range.to <= end) {
      return node.textBetween(range.from - start, range.to - start)
    }
    const { organisation, place, dates } = readEntry(node.attrs)
    return [node.textContent, organisation, place, dates].filter(Boolean).join(' | ')
  },

  addKeyboardShortcuts() {
    /** Enter goes on to the fields: a title is one line. */
    const toFields = () => {
      const { $from } = this.editor.state.selection
      if ($from.parent.type !== this.type) return false
      const dom = this.editor.view.nodeDOM($from.before())
      if (dom instanceof HTMLElement) dom.querySelector('input')?.focus()
      return true
    }
    return {
      Enter: toFields,
      'Shift-Enter': toFields,
      'Mod-Enter': toFields,
      'Alt-ArrowUp': () => moveCurrent(this.editor, -1),
      'Alt-ArrowDown': () => moveCurrent(this.editor, 1),
      /** An entry with nothing in it becomes an ordinary line. */
      Backspace: () => {
        const { selection, tr, schema } = this.editor.state
        const { $from, empty } = selection
        if (!empty || $from.parentOffset > 0 || $from.parent.type !== this.type) return false
        const { organisation, place, dates } = readEntry($from.parent.attrs)
        if (!$from.parent.textContent && !organisation && !place && !dates) {
          change(this.editor, tr.setNodeMarkup($from.before(), schema.nodes.paragraph, {}))
        }
        return true
      },
    }
  },

  addNodeView() {
    return ({ node, getPos, editor, decorations }) => {
      let current = node
      let shownDecorations: readonly Decoration[] = decorations
      const dom = document.createElement('div')
      dom.dataset.type = this.name
      const title = document.createElement('div')
      title.className = 'entry-title'

      const inputs: HTMLInputElement[] = ENTRY_FIELDS.map((field, index) => {
        const input = document.createElement('input')
        input.className = `entry-${field}`
        input.contentEditable = 'false'
        input.maxLength = MAX_FIELD_LENGTH
        input.setAttribute('aria-label', FIELD_LABELS[field])
        input.addEventListener('input', () => {
          const pos = getPos()
          if (!editor.isEditable || pos === undefined) {
            show()
            return
          }
          editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, field, input.value))
        })
        // The toolbar and the keys work on the entry you are filling in.
        input.addEventListener('focus', () => {
          const pos = getPos()
          if (pos === undefined) return
          const end = pos + 1 + current.content.size
          const { tr, doc } = editor.state
          editor.view.dispatch(tr.setSelection(TextSelection.create(doc, end)))
        })
        input.addEventListener('keydown', (event) => {
          if (event.isComposing) return
          if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            event.preventDefault()
            moveCurrent(editor, event.key === 'ArrowUp' ? -1 : 1)
          } else if (event.key === 'Enter') {
            event.preventDefault()
            const pos = getPos()
            const next = inputs[index + 1]
            if (next) next.focus()
            else if (pos !== undefined && editor.isEditable) goToBullets(editor, pos)
          }
        })
        return input
      })

      /** A button that changes the whole entry. */
      function action(label: string, sign: string, make: (index: number) => Transaction | null) {
        const button = document.createElement('button')
        button.type = 'button'
        button.textContent = sign
        button.title = label
        button.setAttribute('aria-label', label)
        // Keeps the cursor where it was.
        button.addEventListener('mousedown', (event) => event.preventDefault())
        button.addEventListener('click', () => {
          const pos = getPos()
          if (pos === undefined) return
          const place = editor.state.doc.resolve(pos)
          // One pasted into a quote or table is not an entry of the resume.
          if (place.depth === 0) change(editor, make(place.index(0)))
        })
        return button
      }
      const actions = document.createElement('div')
      actions.className = 'entry-actions'
      actions.contentEditable = 'false'
      actions.append(
        action('Move up (Alt+↑)', '↑', (index) => moveEntry(editor.state, index, -1)),
        action('Move down (Alt+↓)', '↓', (index) => moveEntry(editor.state, index, 1)),
        action('Delete with its bullets', '×', (index) => deleteEntry(editor.state, index)),
      )

      function show() {
        const hints = hintsIn(shownDecorations)
        const fields = readEntry(current.attrs)
        ENTRY_FIELDS.forEach((field, index) => {
          const input = inputs[index]
          // Not while it is the same: that would move the cursor in it.
          if (input.value !== fields[field]) input.value = fields[field]
          input.placeholder = hints?.[field] ?? ''
        })
        title.dataset.hint = current.content.size === 0 ? (hints?.title ?? '') : ''
      }
      show()
      dom.append(title, ...inputs, actions)

      return {
        dom,
        contentDOM: title,
        ignoreMutation: outside(title),
        // The fields and buttons work on their own; the editor must not take their clicks and keys.
        stopEvent: (event) =>
          event.target instanceof HTMLElement && event.target.closest('input, button') !== null,
        update: (updated, newDecorations) => {
          if (updated.type !== this.type) return false
          current = updated
          shownDecorations = newDecorations
          show()
          return true
        },
      }
    }
  },
})

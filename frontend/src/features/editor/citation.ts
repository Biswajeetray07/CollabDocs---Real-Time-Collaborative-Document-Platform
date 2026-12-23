import { NodeSelection, Plugin, Selection, TextSelection } from '@tiptap/pm/state'
import { Node, type Editor } from '@tiptap/react'
import { CITATION_NODE, citeText, readCites, writeCites, type Cite } from '@/features/paper/cites'

/*
 * A citation in a paper's text. It only holds which sources it names; how it reads ("[1]",
 * "(LeCun et al., 2015)") is drawn by paper-extensions.ts, as it changes with the format.
 */

interface CitationOptions {
  /** Someone wants to cite: by typing "@", or by opening the citation that is now selected. */
  onCite: (typed: boolean) => void
}

export const Citation = Node.create<CitationOptions>({
  name: CITATION_NODE,
  group: 'inline',
  inline: true,
  atom: true,

  addOptions: () => ({ onCite: () => undefined }),

  addAttributes: () => ({
    // As text: the shared document keeps attributes as text.
    cites: {
      default: '[]',
      parseHTML: (element) => writeCites(readCites(element.getAttribute('data-cites'))),
      renderHTML: ({ cites }) => ({ 'data-cites': String(cites) }),
    },
  }),

  parseHTML: () => [{ tag: 'cite[data-cites]' }],

  renderHTML: ({ node, HTMLAttributes }) => [
    'cite',
    HTMLAttributes,
    citeText(readCites(node.attrs.cites)),
  ],

  renderText: ({ node }) => citeText(readCites(node.attrs.cites)),

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        if (!selectedCites(this.editor)) return false
        this.options.onCite(false)
        return true
      },
    }
  },

  addProseMirrorPlugins() {
    const { onCite } = this.options
    return [
      new Plugin({
        props: {
          handleTextInput(view, from, to, text) {
            if (text !== '@' || from !== to) return false
            const { parent, parentOffset } = view.state.doc.resolve(from)
            const marks = view.state.storedMarks ?? view.state.selection.$from.marks()
            if (parent.type.spec.code || marks.some((mark) => mark.type.spec.code)) return false
            // Not in the middle of a word: that is an email address.
            const before = parent.textBetween(Math.max(0, parentOffset - 1), parentOffset, '', ' ')
            if (before && !/[\s([]/.test(before)) return false
            onCite(true)
            return true
          },
          handleClickOn(view, _pos, node, nodePos, _event, direct) {
            if (!direct || node.type.name !== CITATION_NODE || !view.editable) return false
            const { doc, tr } = view.state
            view.dispatch(tr.setSelection(NodeSelection.create(doc, nodePos)))
            onCite(false)
            return true
          },
        },
      }),
    ]
  },
})

/** What the selected citation names; null if no citation is selected. */
export function selectedCites({ state: { selection } }: Editor): Cite[] | null {
  const isCitation =
    selection instanceof NodeSelection && selection.node.type.name === CITATION_NODE
  return isCitation ? readCites(selection.node.attrs.cites) : null
}

/** Changes the selected citation (without sources it goes), or adds one after the selection. */
export function cite(editor: Editor, cites: readonly Cite[]): void {
  const { state, view } = editor
  const { schema, selection, tr } = state
  const citation = schema.nodes[CITATION_NODE].create({ cites: writeCites(cites) })

  if (selectedCites(editor)) {
    if (cites.length === 0) tr.deleteSelection()
    else tr.replaceWith(selection.from, selection.to, citation)
    // After it, so typing goes on there instead of replacing it.
    tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map(selection.to)))
  } else {
    if (cites.length === 0) return
    const { $to } = selection
    const $at = $to.parent.inlineContent ? $to : Selection.near($to, -1).$to
    const { parent, parentOffset, pos } = $at
    if (!parent.inlineContent || parent.type.spec.code) return
    // A citation or formula counts as a word ("x"), a line break as a space.
    const before = parent.textBetween(Math.max(0, parentOffset - 1), parentOffset, '', (leaf) =>
      leaf.type.name === 'hardBreak' ? ' ' : 'x',
    )
    const space = before && !/[\s([]/.test(before) ? [schema.text(' ')] : []
    tr.insert(pos, [...space, citation])
    tr.setSelection(TextSelection.create(tr.doc, pos + space.length + 1))
  }
  view.dispatch(tr.scrollIntoView())
}

/** The "@" that was typed to cite, after all as text. */
export function typeAtSign({ state, view }: Editor): void {
  view.dispatch(state.tr.insertText('@').scrollIntoView())
}

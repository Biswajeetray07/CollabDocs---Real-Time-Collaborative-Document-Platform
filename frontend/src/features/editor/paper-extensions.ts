import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { Plugin, PluginKey, Selection, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { Extension, mergeAttributes, Node, type Editor } from '@tiptap/react'
import { referenceElement } from '@/features/paper/build-paper'
import { citedIn, citePaper, type CitedPaper } from '@/features/paper/citations'
import { CITATION_NODE, readCites } from '@/features/paper/cites'
import { labelsIn } from '@/features/paper/numbering'
import { isReferencesTitle } from '@/features/paper/paper-parts'

/*
 * What only a research paper has: table captions, and what is worked out from its text: the
 * numbers of its sections and tables, its citations (citation.ts) and list of references.
 */

const TABLE_CAPTION = 'tableCaption'

/** The line above a table that says what it shows. "Table 1" before it is drawn, not typed. */
export const TableCaption = Node.create({
  name: TABLE_CAPTION,
  group: 'block',
  content: 'inline*',

  parseHTML() {
    // Before the ordinary paragraph, which also reads <p>.
    return [{ tag: `p[data-type="${this.name}"]`, priority: 51 }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['p', mergeAttributes(HTMLAttributes, { 'data-type': this.name }), 0]
  },

  addKeyboardShortcuts() {
    return {
      // On into the table (or whatever is below), not a second caption.
      Enter: () => {
        const { state, view } = this.editor
        const { $from } = state.selection
        if ($from.parent.type !== this.type) return false
        const { tr } = state
        const after = $from.after()
        if (!tr.doc.nodeAt(after)) tr.insert(after, state.schema.nodes.paragraph.create())
        tr.setSelection(Selection.near(tr.doc.resolve(after)))
        view.dispatch(tr.scrollIntoView())
        return true
      },
    }
  },
})

/** Puts the cursor in the caption of the table you are in, adding one if it has none. */
export function captionTable({ state, view }: Editor): void {
  const { $from } = state.selection
  let depth = $from.depth
  while (depth > 0 && $from.node(depth).type.name !== 'table') depth -= 1
  if (depth === 0) return

  const { tr } = state
  const start = $from.before(depth)
  const hasCaption = tr.doc.resolve(start).nodeBefore?.type.name === TABLE_CAPTION
  if (!hasCaption) tr.insert(start, state.schema.nodes[TABLE_CAPTION].create())
  tr.setSelection(TextSelection.create(tr.doc, hasCaption ? start - 1 : start + 1))
  view.dispatch(tr.scrollIntoView())
  view.focus()
}

interface NumbersState {
  /** null until the paper's details have loaded: no numbers rather than the wrong ones. */
  paper: CitedPaper | null
  decorations: DecorationSet
}

const numbersKey = new PluginKey<NumbersState>('paper-numbers')

/** The citations as the format writes them, and the list of what they cite under "References". */
function drawCitations(doc: ProseMirrorNode, paper: CitedPaper): Decoration[] {
  const decorations: Decoration[] = []
  const { references, textOf } = citePaper(citedIn(doc), paper)
  const titles = new Map(paper.sources.map(({ id, title }) => [id, title]))

  doc.descendants((node, pos) => {
    if (node.type.name !== CITATION_NODE) return
    const cites = readCites(node.attrs.cites)
    const isMissing = cites.length === 0 || cites.some(({ id }) => !titles.has(id))
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, {
        'data-cite': textOf(cites),
        title: cites.map(({ id }) => titles.get(id) ?? 'This source was deleted').join('\n'),
        ...(isMissing && { 'data-missing': '' }),
      }),
    )
  })

  let listPos: number | null = null
  doc.forEach((node, pos) => {
    if (listPos === null && node.type.name === 'heading' && isReferencesTitle(node.textContent)) {
      listPos = pos + node.nodeSize
    }
  })
  if (listPos !== null && references.length > 0) {
    const list = () => {
      const element = document.createElement('div')
      element.className = 'paper-references'
      element.append(
        ...references.map(({ label, text }) => referenceElement(doc.type.schema, label, text)),
      )
      return element
    }
    decorations.push(
      Decoration.widget(listPos, list, {
        // Drawn again only when the list has changed; its links are its own.
        key: JSON.stringify(references),
        side: -1,
        stopEvent: () => true,
        ignoreSelection: true,
      }),
    )
  }
  return decorations
}

function draw(doc: ProseMirrorNode, paper: CitedPaper | null): NumbersState {
  if (!paper) return { paper, decorations: DecorationSet.empty }
  const { format } = paper
  const decorations = [...labelsIn(doc, format)].map(([pos, { text, ownLine }]) => {
    const node = doc.nodeAt(pos)
    const isEmptyCaption = node?.type.name === TABLE_CAPTION && node.childCount === 0
    return Decoration.node(pos, pos + (node?.nodeSize ?? 0), {
      'data-label': text,
      ...(ownLine && { 'data-label-above': '' }),
      ...(isEmptyCaption && { 'data-hint': 'What does this table show?' }),
    })
  })
  // The abstract is set in another type (paper.css).
  let inAbstract = false
  doc.forEach((node, pos) => {
    if (node.type.name === 'heading') {
      inAbstract = node.textContent.trim().toLowerCase() === 'abstract'
    } else if (inAbstract) {
      decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'paper-abstract' }))
    }
  })
  decorations.push(...drawCitations(doc, paper))
  return { paper, decorations: DecorationSet.create(doc, decorations) }
}

/**
 * Draws the numbers before headings and captions (index.css), the citations and the list of
 * references, and marks the abstract. What it draws is never part of the text.
 */
export const PaperNumbers = Extension.create({
  name: 'paperNumbers',
  addProseMirrorPlugins: () => [
    new Plugin<NumbersState>({
      key: numbersKey,
      state: {
        init: (_config, { doc }) => draw(doc, null),
        apply(tr, value, _before, { doc }) {
          const paper = (tr.getMeta(numbersKey) as CitedPaper | undefined) ?? value.paper
          return paper === value.paper && !tr.docChanged ? value : draw(doc, paper)
        },
      },
      props: {
        decorations: (state) => numbersKey.getState(state)?.decorations,
        // Empty: what a citation says comes from its decoration.
        nodeViews: { [CITATION_NODE]: () => ({ dom: document.createElement('cite') }) },
      },
    }),
  ],
})

/** Numbers and cites as this format does, with these sources. */
export function setPaperDetails({ state, view }: Editor, paper: CitedPaper): void {
  view.dispatch(state.tr.setMeta(numbersKey, paper))
}

import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import {
  NodeSelection,
  Plugin,
  Selection,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state'
import { Node, type Editor } from '@tiptap/react'
import {
  drawMath,
  EQUATION_NODE,
  isMath,
  MATH_NODE,
  mathText,
  tidyLatex,
  type Formula,
} from '@/features/paper/math'

/*
 * Formulas in a paper's text: inside a sentence, or on a line of their own. They hold their LaTeX
 * (features/paper/math.ts); the numbers of equations are drawn by paper-extensions.ts.
 */

function drawn(tag: string, attribute: string, formula: Formula): HTMLElement {
  const element = document.createElement(tag)
  element.setAttribute(attribute, formula.latex)
  element.setAttribute('role', 'math')
  element.setAttribute('aria-label', formula.latex)
  drawMath(element, formula)
  return element
}

const formulaOf = (node: ProseMirrorNode): Formula => ({
  latex: String(node.attrs.latex),
  isBlock: node.type.name === EQUATION_NODE,
})

export const InlineMath = Node.create({
  name: MATH_NODE,
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes: () => ({
    latex: {
      default: '',
      parseHTML: (element) => tidyLatex(element.getAttribute('data-math') ?? '', false),
    },
  }),

  parseHTML: () => [{ tag: 'span[data-math]' }],
  renderHTML: ({ node }) => drawn('span', 'data-math', formulaOf(node)),
  renderText: ({ node }) => mathText(formulaOf(node)),
})

interface EquationOptions {
  /** Someone wants to write a formula: by typing "$$", or by opening the one now selected. */
  onMath: (typed: boolean) => void
}

/** Also handles the keys and clicks of formulas inside sentences. */
export const Equation = Node.create<EquationOptions>({
  name: EQUATION_NODE,
  group: 'block',
  atom: true,

  addOptions: () => ({ onMath: () => undefined }),

  addAttributes: () => ({
    latex: {
      default: '',
      parseHTML: (element) => tidyLatex(element.getAttribute('data-equation') ?? '', true),
    },
  }),

  parseHTML: () => [{ tag: 'div[data-equation]' }],
  renderHTML: ({ node }) => drawn('div', 'data-equation', formulaOf(node)),
  renderText: ({ node }) => mathText(formulaOf(node)),

  addKeyboardShortcuts() {
    return {
      Enter: () => {
        if (!selectedMath(this.editor)) return false
        this.options.onMath(false)
        return true
      },
    }
  },

  addProseMirrorPlugins() {
    const { onMath } = this.options
    return [
      new Plugin({
        props: {
          handleTextInput(view, from, to, text) {
            if (text !== '$' || from !== to) return false
            const { parent } = view.state.doc.resolve(from)
            const marks = view.state.storedMarks ?? view.state.selection.$from.marks()
            if (parent.type.spec.code || marks.some((mark) => mark.type.spec.code)) return false
            if (!isAfterDollar(view.state.selection)) return false
            onMath(true)
            return true
          },
          handleClickOn(view, _pos, node, nodePos, _event, direct) {
            if (!direct || !isMath(node.type.name) || !view.editable) return false
            const { doc, tr } = view.state
            view.dispatch(tr.setSelection(NodeSelection.create(doc, nodePos)))
            onMath(false)
            return true
          },
        },
      }),
    ]
  },
})

/** Whether a "$" was typed right before the cursor. */
function isAfterDollar({ $from }: Selection): boolean {
  const { parent, parentOffset } = $from
  return parentOffset > 0 && parent.textBetween(parentOffset - 1, parentOffset, '', ' ') === '$'
}

/** The selected formula; null if none is selected. */
export function selectedMath({ state: { selection } }: Editor): Formula | null {
  const isFormula = selection instanceof NodeSelection && isMath(selection.node.type.name)
  return isFormula ? formulaOf(selection.node) : null
}

/** Selected text that can become a formula: part of one line, and nothing but text. */
function selectedText({ $from, $to }: Selection): string {
  if (!$from.sameParent($to) || !$from.parent.isTextblock) return ''
  const text = $from.parent.textBetween($from.parentOffset, $to.parentOffset)
  return text.length === $to.pos - $from.pos ? text : ''
}

/** What to start writing from: the selected formula or text. `typed`: "$$" was typed for it. */
export function mathAtCursor(editor: Editor, typed: boolean): Formula {
  const selected = selectedMath(editor)
  if (selected) return selected
  const { selection } = editor.state
  const { parent } = selection.$from
  const text = selectedText(selection)
  return {
    latex: tidyLatex(text, false),
    // On an empty line (but for the first "$") it gets that line to itself.
    isBlock:
      parent.type.name === 'paragraph' && !text && parent.content.size === (typed ? 1 : 0),
  }
}

/** Changes the selected formula, or adds one at the cursor. */
export function putMath(editor: Editor, { latex, isBlock }: Formula, typed: boolean): void {
  const { state, view } = editor
  const { schema, tr } = state
  const node = schema.nodes[isBlock ? EQUATION_NODE : MATH_NODE].create({ latex })
  const current = selectedMath(editor)
  const { from, to } = tr.selection

  if (current && !isBlock) {
    const inLine = current.isBlock ? schema.nodes.paragraph.create(null, node) : node
    tr.replaceWith(from, to, inLine)
    // After it, so typing goes on there instead of replacing it.
    tr.setSelection(TextSelection.create(tr.doc, from + (current.isBlock ? 2 : 1)))
  } else if (current?.isBlock) {
    tr.replaceWith(from, to, node)
    moveBelow(tr, from + 1)
  } else {
    if (typed && isAfterDollar(tr.selection)) tr.delete(from - 1, from)
    else if (current || selectedText(tr.selection)) tr.deleteSelection()
    else tr.setSelection(Selection.near(tr.selection.$to, -1))
    if (isBlock) insertEquation(tr, node)
    else insertInLine(tr, node)
  }
  view.dispatch(tr.scrollIntoView())
}

function insertInLine(tr: Transaction, node: ProseMirrorNode): void {
  const { parent, pos } = tr.selection.$from
  if (!parent.inlineContent || parent.type.spec.code) return
  tr.insert(pos, node)
  tr.setSelection(TextSelection.create(tr.doc, pos + 1))
}

/**
 * Between the paragraphs of the paper: a sentence is divided at the cursor. From inside a list or
 * table it goes below that, as only equations between paragraphs have a number.
 */
function insertEquation(tr: Transaction, node: ProseMirrorNode): void {
  const { $from, to } = tr.selection
  const { parent, parentOffset, depth, pos } = $from
  let at = depth === 0 ? to : $from.after(1)
  if (depth === 1 && parent.type.name === 'paragraph') {
    if (parent.content.size === 0) {
      at = $from.before()
      tr.replaceWith(at, $from.after(), node)
      moveBelow(tr, at + 1)
      return
    }
    if (parentOffset === 0) {
      at = $from.before()
    } else if (parentOffset < parent.content.size) {
      tr.split(pos)
      at = pos + 1
      // The space that stood between the two halves.
      if (tr.doc.textBetween(pos + 2, pos + 3, '', 'x') === ' ') tr.delete(pos + 2, pos + 3)
    }
  }
  tr.insert(at, node)
  moveBelow(tr, at + 1)
}

/** Puts the cursor in what follows the equation, adding a line at the end of the paper. */
function moveBelow(tr: Transaction, after: number): void {
  if (!tr.doc.nodeAt(after)) tr.insert(after, tr.doc.type.schema.nodes.paragraph.create())
  tr.setSelection(Selection.near(tr.doc.resolve(after)))
}

export function removeMath({ state, view }: Editor): void {
  view.dispatch(state.tr.deleteSelection().scrollIntoView())
}

/** The second "$" that was typed for a formula, after all as text. */
export function typeDollarSign({ state, view }: Editor): void {
  view.dispatch(state.tr.insertText('$').scrollIntoView())
}

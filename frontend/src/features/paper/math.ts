import type { JSONContent } from '@tiptap/react'

/*
 * Formulas of a paper, saved as the LaTeX they are written in and drawn with KaTeX. KaTeX is large
 * and most documents have no formula, so it is loaded when the first one is drawn.
 */

/** The editor's node types: a formula inside a sentence, and one on a line of its own. */
export const MATH_NODE = 'math'
export const EQUATION_NODE = 'equation'

export interface Formula {
  latex: string
  /** On a line of its own, with a number. */
  isBlock: boolean
}

export const MAX_LATEX_LENGTH = 2000

export const isMath = (type: string | undefined) => type === MATH_NODE || type === EQUATION_NODE

export const hasMath = (node: JSONContent): boolean =>
  isMath(node.type) || (node.content ?? []).some(hasMath)

/** As the assistant reads and writes formulas; ai-service/app/prosemirror.py does the same. */
export const mathText = ({ latex, isBlock }: Formula) =>
  isBlock ? `$$\n${latex}\n$$` : `$${latex}$`

/**
 * LaTeX copied from a paper, without what only belongs around a formula: dollar signs, comments,
 * its label. What is left can be drawn, and put into a LaTeX file, on its own.
 */
export function tidyLatex(text: string, isBlock: boolean): string {
  const latex = text
    .replace(/((?<!\\)(?:\\\\)*)%.*/g, '$1')
    .trim()
    .replace(/^(\$\$?)([^$]*)\1$/, '$2')
    .replace(/^\\[[(]([\s\S]*)\\[\])]$/, '$1')
    .replace(/\\(?:label|tag\*?)\s*\{[^{}]*\}/g, '')
    .replace(/\\(?:begin|end)\{(?:equation|displaymath|math)\*?\}/g, '')
    // Those that can stand inside an equation.
    .replace(/\\(begin|end)\{(align|gather)\*?\}/g, '\\$1{$2ed}')
    .trim()
  if (!isBlock) return latex.replace(/\s+/g, ' ')

  const lines = latex.replace(/\s*\n\s*/g, '\n')
  // LaTeX only breaks lines inside something that holds several.
  const isLoose = lines.includes('\\\\') && !lines.includes('\\begin')
  return isLoose ? `\\begin{aligned}\n${lines}\n\\end{aligned}` : lines
}

// ── Drawing ─────────────────────────────────────────────────────────────────

type Katex = (typeof import('katex'))['default']

let katex: Katex | null = null
let loading: Promise<void> | null = null

/** Resolves once formulas can be drawn; rejects without a connection. */
export function loadMath(): Promise<void> {
  loading ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(
    ([module]) => {
      katex = module.default
    },
    (error: unknown) => {
      // Tried again for the next formula.
      loading = null
      throw error
    },
  )
  return loading
}

const optionsFor = ({ isBlock }: Formula) => ({
  displayMode: isBlock,
  strict: false,
  // In em: nothing can cover the page.
  maxSize: 20,
})

/** Draws the formula into the element: at once, or as soon as KaTeX is there. */
export function drawMath(element: HTMLElement, formula: Formula): void {
  if (katex) {
    const options = { ...optionsFor(formula), output: 'html', throwOnError: false } as const
    katex.render(formula.latex, element, options)
    return
  }
  element.textContent = formula.latex
  loadMath().then(
    () => drawMath(element, formula),
    // Without a connection it stays as it was written.
    () => undefined,
  )
}

/** Why the formula cannot be drawn; null if it can, or if KaTeX is not there to tell. */
export function mathProblem(formula: Formula): string | null {
  if (!katex) return null
  try {
    katex.renderToString(formula.latex, optionsFor(formula))
    return null
  } catch (error) {
    return error instanceof katex.ParseError ? error.rawMessage : 'It cannot be drawn'
  }
}

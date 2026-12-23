import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'
import { letter, paperFormats, roman } from './formats'
import { EQUATION_NODE, isMath } from './math'
import type { PaperFormat } from './types'

/*
 * The numbers of a paper's sections, tables and equations. They are worked out from the text and
 * never part of it, so they are always right after something is added or moved, and follow the
 * format.
 */

/** Sections without a number, in every format. */
const UNNUMBERED = new Set([
  'abstract',
  'keywords',
  'index terms',
  'references',
  'bibliography',
  'works cited',
  'acknowledgment',
  'acknowledgments',
  'acknowledgement',
  'acknowledgements',
])

interface Block {
  type: string
  /** Of a heading. */
  level: number
  text: string
}

export interface BlockLabel {
  text: string
  /** Above the text it belongs to, instead of before it. */
  ownLine: boolean
}

function headingLabel(counts: number[], style: 'roman' | 'decimal'): string {
  const number = counts.at(-1) ?? 1
  if (style === 'decimal') return counts.join('.')
  if (counts.length === 1) return `${roman(number)}.`
  return counts.length === 2 ? `${letter(number)}.` : `${number})`
}

/** The label of each block, or null for those without one. */
export function labelBlocks(blocks: readonly Block[], format: PaperFormat): (BlockLabel | null)[] {
  const rules = paperFormats[format]
  let tables = 0
  let equations = 0
  // The headings we are inside of, by level, and how many there were at each depth. By depth and
  // not by level: a paper whose sections are Heading 2 still starts at 1.
  const levels: number[] = []
  const counts: number[] = []
  let unnumbered: number | null = null

  return blocks.map(({ type, level, text }) => {
    if (type === 'tableCaption') {
      tables += 1
      return { text: rules.tableLabel(tables), ownLine: rules.tableLabelOnOwnLine }
    }
    if (type === EQUATION_NODE) {
      equations += 1
      return { text: `(${equations})`, ownLine: false }
    }
    const title = text.trim().toLowerCase()
    if (type !== 'heading' || !title || rules.headings === 'none') return null
    // Below "References" and the like nothing is numbered either.
    if (unnumbered !== null && level > unnumbered) return null
    unnumbered = UNNUMBERED.has(title) ? level : null
    if (unnumbered !== null) return null

    while ((levels.at(-1) ?? 0) >= level) levels.pop()
    levels.push(level)
    const depth = levels.length
    counts[depth - 1] = (counts[depth - 1] ?? 0) + 1
    counts.length = depth
    if (depth > rules.numberedLevels) return null
    return { text: headingLabel(counts, rules.headings), ownLine: false }
  })
}

/** The labels in the open editor's text, by the position of their block. */
export function labelsIn(doc: ProseMirrorNode, format: PaperFormat): Map<number, BlockLabel> {
  const positions: number[] = []
  const blocks: Block[] = []
  doc.forEach((node, pos) => {
    positions.push(pos)
    blocks.push({ type: node.type.name, level: Number(node.attrs.level), text: node.textContent })
  })
  const labels = new Map<number, BlockLabel>()
  labelBlocks(blocks, format).forEach((label, index) => {
    if (label) labels.set(positions[index], label)
  })
  return labels
}

/** With the LaTeX of formulas, so that a paragraph with nothing else is not taken for empty. */
export function textOf(node: JSONContent): string {
  if (isMath(node.type)) return String(node.attrs?.latex ?? '')
  return node.text ?? (node.content ?? []).map(textOf).join('')
}

/** The labels of saved text, one for each block. */
export function labelNodes(nodes: JSONContent[], format: PaperFormat): (BlockLabel | null)[] {
  return labelBlocks(
    nodes.map((node) => ({
      type: node.type ?? '',
      level: Number(node.attrs?.level),
      text: textOf(node),
    })),
    format,
  )
}

/** The paper with its numbers written into the text, for its pages and Word. */
export function withLabels(doc: JSONContent, format: PaperFormat): JSONContent {
  const nodes = doc.content ?? []
  const labels = labelNodes(nodes, format)
  return {
    ...doc,
    content: nodes.map((node, index) => {
      const label = labels[index]
      if (!label) return node
      // An equation has no text to write it into; it is printed at the other end of the line.
      if (node.type === EQUATION_NODE) {
        return { ...node, attrs: { ...node.attrs, label: label.text } }
      }
      const isBold = node.type === 'tableCaption' && paperFormats[format].tableLabelBold
      const marks = isBold ? { marks: [{ type: 'bold' }] } : {}
      const before: JSONContent[] = label.ownLine
        ? [{ type: 'text', text: label.text, ...marks }, { type: 'hardBreak' }]
        : [{ type: 'text', text: `${label.text} `, ...marks }]
      return { ...node, content: [...before, ...(node.content ?? [])] }
    }),
  }
}

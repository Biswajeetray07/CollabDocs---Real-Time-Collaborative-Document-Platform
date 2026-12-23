import type { JSONContent } from '@tiptap/react'
import { CITATION_NODE, citeText, readCites } from '@/features/paper/cites'
import { EQUATION_NODE, isMath, mathText } from '@/features/paper/math'

/* The text inside a block as the assistant reads it, with citations and formulas written out. */

export const formulaText = (type: string | undefined, attrs: JSONContent['attrs']) =>
  mathText({ latex: String(attrs?.latex ?? ''), isBlock: type === EQUATION_NODE })

export function inlineText(node: JSONContent): string {
  if (node.type === 'text') return node.text ?? ''
  if (node.type === 'hardBreak') return '\n'
  if (node.type === CITATION_NODE) return citeText(readCites(node.attrs?.cites))
  if (isMath(node.type)) return formulaText(node.type, node.attrs)
  return (node.content ?? []).map(inlineText).join('')
}

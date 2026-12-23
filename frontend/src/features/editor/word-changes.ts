import { Mark, type Fragment, type Node as ProseMirrorNode } from '@tiptap/pm/model'

/** Words that go (from..to, counted inside the block) and what comes in their place. */
export interface WordChange {
  from: number
  to: number
  content: Fragment
}

interface Token {
  text: string
  marks: readonly Mark[]
  from: number
  to: number
}

/** Longest comparison worth making (words of one × words of the other). */
const MAX_COMPARISONS = 1_000_000

/** Words, spaces and punctuation marks. Any space or line break counts as the same space. */
function tokensOf(block: ProseMirrorNode): Token[] {
  const tokens: Token[] = []
  block.forEach((child, offset) => {
    if (!child.isText) {
      // With its attributes: a citation of another source is another word.
      const text =
        child.type.name === 'hardBreak' ? ' ' : `${child.type.name} ${JSON.stringify(child.attrs)}`
      tokens.push({ text, marks: [], from: offset, to: offset + child.nodeSize })
      return
    }
    for (const match of (child.text ?? '').matchAll(/\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu)) {
      const from = offset + match.index
      const text = /^\s/.test(match[0]) ? ' ' : match[0]
      tokens.push({ text, marks: child.marks, from, to: from + match[0].length })
    }
  })
  return tokens
}

/** The AI does not see formatting, so a plain word in its text keeps the formatting it had. */
function same(before: Token, after: Token): boolean {
  return (
    before.text === after.text &&
    (after.marks.length === 0 || Mark.sameSet(before.marks, after.marks))
  )
}

/**
 * The words that differ between a paragraph or heading and its new version, so only those are
 * shown and replaced, and the rest keeps its formatting, links and comments. Null when the two
 * are better shown (and replaced) whole: another kind of block, or mostly new text.
 */
export function wordChanges(before: ProseMirrorNode, after: ProseMirrorNode): WordChange[] | null {
  if (!before.isTextblock || before.type.spec.code || !before.sameMarkup(after)) return null
  const a = tokensOf(before)
  const b = tokensOf(after)
  if (a.length * b.length > MAX_COMPARISONS) return null

  // common[i][j]: how many tokens a[i..] and b[j..] share, in order.
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      common[i][j] = same(a[i], b[j])
        ? common[i + 1][j + 1] + 1
        : Math.max(common[i + 1][j], common[i][j + 1])
    }
  }

  const changes: WordChange[] = []
  const startOf = (tokens: Token[], index: number, block: ProseMirrorNode) =>
    index < tokens.length ? tokens[index].from : block.content.size
  let keptWords = 0
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && same(a[i], b[j])) {
      if (a[i].text !== ' ') keptWords += 1
      i += 1
      j += 1
      continue
    }
    const from = startOf(a, i, before)
    const newFrom = startOf(b, j, after)
    while ((i < a.length || j < b.length) && !(i < a.length && j < b.length && same(a[i], b[j]))) {
      if (j >= b.length || (i < a.length && common[i + 1][j] >= common[i][j + 1])) i += 1
      else j += 1
    }
    changes.push({
      from,
      to: startOf(a, i, before),
      content: after.content.cut(newFrom, startOf(b, j, after)),
    })
  }

  const words = (tokens: Token[]) => tokens.filter((token) => token.text !== ' ').length
  return keptWords * 2 < Math.max(words(a), words(b)) ? null : changes
}

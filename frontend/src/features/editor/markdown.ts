import type { JSONContent } from '@tiptap/react'

/**
 * A document as Markdown (GitHub's flavour, with tables and checklists), for editors that take
 * it: Dev.to, GitHub, Hashnode. Underline has no Markdown, so only its text is kept.
 */
export function toMarkdown(title: string, doc: JSONContent): string {
  return [`# ${escapeText(title)}`, blocks(doc.content)].filter(Boolean).join('\n\n') + '\n'
}

function blocks(nodes: JSONContent[] = []): string {
  return nodes.map(block).filter(Boolean).join('\n\n')
}

function block(node: JSONContent): string {
  const { content = [], attrs } = node
  switch (node.type) {
    case 'paragraph':
    case 'tableCaption':
      return escapeLineStarts(inline(content).trim())
    case 'heading':
      return `${'#'.repeat(Number(attrs?.level ?? 1))} ${inline(content).trim()}`
    case 'bulletList':
      return content.map((item) => listItem('- ', item)).join('\n')
    case 'orderedList': {
      const start = Number(attrs?.start ?? 1)
      return content.map((item, index) => listItem(`${start + index}. `, item)).join('\n')
    }
    case 'taskList':
      return content.map((item) => listItem('- ', item, item.attrs?.checked ? '[x] ' : '[ ] ')).join('\n')
    case 'blockquote':
      return blocks(content).replace(/^/gm, '> ').replace(/^> $/gm, '>')
    case 'codeBlock': {
      const code = plainText(content)
      const fence = '`'.repeat(Math.max(3, longestTicks(code) + 1))
      return `${fence}${String(attrs?.language ?? '')}\n${code}\n${fence}`
    }
    case 'horizontalRule':
      return '---'
    case 'table':
      return table(content)
    default:
      return blocks(content)
  }
}

/** The item's further lines are indented under its text, which is what keeps them in it. */
function listItem(marker: string, item: JSONContent, box = ''): string {
  const text = (item.content ?? [])
    .map((child, index) => {
      const separator = index === 0 ? '' : child.type?.endsWith('List') ? '\n' : '\n\n'
      return separator + block(child)
    })
    .join('')
  return marker + box + text.replace(/\n(?=[^\n])/g, `\n${' '.repeat(marker.length)}`)
}

/** Markdown tables always have a header row: the first one, whatever it was. */
function table(rows: JSONContent[]): string {
  const lines = rows.map((row) => {
    const cells = (row.content ?? []).map((cell) =>
      blocks(cell.content).replace(/\s*\n\s*/g, '<br>').replace(/\|/g, '\\|'),
    )
    return `| ${cells.join(' | ')} |`
  })
  const columns = rows[0]?.content?.length ?? 0
  lines.splice(1, 0, `|${' --- |'.repeat(columns)}`)
  return lines.join('\n')
}

// ─── Text and its formatting ────────────────────────────────────────────────

const MARKS = ['link', 'bold', 'italic', 'strike']
const DELIMITERS: Record<string, string> = { bold: '**', italic: '*', strike: '~~' }

/**
 * Formats one kind of mark at a time, outermost first, over neighbouring text that shares it:
 * the result is always properly nested.
 */
function inline(nodes: JSONContent[], marks = MARKS): string {
  const [mark, ...inner] = marks
  if (mark === undefined) return nodes.map(leaf).join('')

  let result = ''
  for (let start = 0; start < nodes.length; ) {
    const key = markKey(nodes[start], mark)
    let end = start + 1
    while (end < nodes.length && markKey(nodes[end], mark) === key) end++
    const text = inline(nodes.slice(start, end), inner)
    if (key === null) result += text
    else if (mark === 'link') {
      // "wow!" right before a link would read as an image.
      result = result.replace(/!$/, '\\!') + around(text, '[', `](${linkTarget(key)})`)
    } else {
      const delimiter = DELIMITERS[mark] ?? ''
      result += around(text, delimiter, delimiter)
    }
    start = end
  }
  return result
}

/** null without the mark; for a link its address, so two links side by side stay two. */
function markKey(node: JSONContent | undefined, type: string): string | null {
  const mark = node?.marks?.find((candidate) => candidate.type === type)
  return mark ? String(mark.attrs?.href ?? '') : null
}

/** Spaces at the ends stay outside: Markdown doesn't read "** bold**" as bold. */
function around(text: string, open: string, close: string): string {
  const inner = text.trim()
  if (!inner) return text
  const start = text.indexOf(inner)
  return text.slice(0, start) + open + inner + close + text.slice(start + inner.length)
}

function linkTarget(href: string): string {
  return /[\s()<>]/.test(href) ? `<${href.replace(/[\s<>]/g, (char) => encodeURIComponent(char))}>` : href
}

function leaf(node: JSONContent): string {
  if (node.type === 'hardBreak') return '  \n'
  const text = node.text ?? ''
  if (!node.marks?.some((mark) => mark.type === 'code')) return escapeText(text)
  const ticks = '`'.repeat(longestTicks(text) + 1)
  const space = text.startsWith('`') || text.endsWith('`') ? ' ' : ''
  return ticks + space + text + space + ticks
}

function plainText(nodes: JSONContent[]): string {
  return nodes.map((node) => (node.type === 'hardBreak' ? '\n' : (node.text ?? ''))).join('')
}

function longestTicks(text: string): number {
  return Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
}

/** Characters typed as text stay text. */
function escapeText(text: string): string {
  return text.replace(/[\\`*_[\]<~]/g, '\\$&').replace(/&(?=#?\w+;)/g, '\\&')
}

/** So does a line that starts like a heading, list, quote or divider. */
function escapeLineStarts(text: string): string {
  return text
    .replace(/^(#{1,6}(?=\s|$)|[-+](?=\s|$|-)|[>=])/gm, '\\$1')
    .replace(/^(\d+)([.)])(?=\s|$)/gm, '$1\\$2')
}

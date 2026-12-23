import { citesToHtml } from '@/features/paper/cites'
import { ENTRY_FIELDS, ENTRY_NODE, parseEntryLine } from '@/features/resume/entries'

/*
 * The small part of Markdown the assistant writes: headings, paragraphs, lists (incl. task
 * items), quotes, code blocks, rules, tables, $$equations$$, and **bold**, *italic*, `code`,
 * $formulas$, [links](url) inside lines. Parsed once, then drawn in the panel (markdown-view.tsx)
 * or turned into HTML for the editor (where [@key] is a paper's citation).
 */

export type Inline =
  | { kind: 'text' | 'bold' | 'italic' | 'code' | 'math'; text: string }
  | { kind: 'link'; text: string; href: string }

export type Block =
  | { type: 'heading'; level: 1 | 2 | 3; inlines: Inline[] }
  | { type: 'paragraph'; inlines: Inline[] }
  | { type: 'list'; ordered: boolean; items: { checked: boolean | null; inlines: Inline[] }[] }
  | { type: 'quote'; inlines: Inline[] }
  | { type: 'code'; text: string }
  | { type: 'math'; latex: string }
  | { type: 'rule' }
  | { type: 'table'; header: Inline[][]; rows: Inline[][][] }

const HEADING = /^(#{1,6})\s+(.*)$/
const TABLE_ROW = /^\s*\|.*\|\s*$/
const TABLE_DIVIDER = /^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/

/** Split at each |, except an escaped one (\|), which is part of the text. */
function tableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/(?<!\\)\|$/, '')
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replaceAll('\\|', '|'))
}
const BULLET = /^\s*[-*+]\s+(.*)$/
const ORDERED = /^\s*\d+[.)]\s+(.*)$/
const TASK = /^\[([ xX])\]\s+(.*)$/
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/

/** The equation that starts at this line and the line it ends on; null if there is none. */
function equationAt(lines: string[], first: number): { latex: string; last: number } | null {
  if (!lines[first].trimStart().startsWith('$$')) return null
  let text = ''
  for (let last = first; last < lines.length; last += 1) {
    text += `${lines[last].trim()}\n`
    const [, latex] = /^\$\$([^$]+)\$\$\n$/.exec(text) ?? []
    if (latex?.trim()) return { latex: latex.trim(), last }
  }
  return null
}

export function parseMarkdown(source: string): Block[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n')
  const blocks: Block[] = []
  let paragraph: string[] = []

  const flush = () => {
    if (paragraph.length) blocks.push({ type: 'paragraph', inlines: parseInline(paragraph.join(' ')) })
    paragraph = []
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]

    if (line.trimStart().startsWith('```')) {
      flush()
      const code: string[] = []
      i += 1
      while (i < lines.length && !lines[i].trimStart().startsWith('```')) code.push(lines[i++])
      blocks.push({ type: 'code', text: code.join('\n') })
      continue
    }
    if (!line.trim()) {
      flush()
      continue
    }
    const equation = equationAt(lines, i)
    if (equation) {
      flush()
      blocks.push({ type: 'math', latex: equation.latex })
      i = equation.last
      continue
    }
    if (RULE.test(line)) {
      flush()
      blocks.push({ type: 'rule' })
      continue
    }

    // A table: a header row, a |---|---| divider, then rows.
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1])) {
      flush()
      const header = tableCells(line).map(parseInline)
      const rows: Inline[][][] = []
      i += 2
      while (i < lines.length && TABLE_ROW.test(lines[i])) rows.push(tableCells(lines[i++]).map(parseInline))
      i -= 1
      blocks.push({ type: 'table', header, rows })
      continue
    }

    const heading = HEADING.exec(line)
    if (heading) {
      flush()
      const level = Math.min(heading[1].length, 3) as 1 | 2 | 3
      blocks.push({ type: 'heading', level, inlines: parseInline(heading[2]) })
      continue
    }

    const bullet = BULLET.exec(line)
    const ordered = bullet ? null : ORDERED.exec(line)
    const itemText = bullet?.[1] ?? ordered?.[1]
    if (itemText !== undefined) {
      flush()
      const isOrdered = ordered !== null
      const last = blocks.at(-1)
      let list = last?.type === 'list' && last.ordered === isOrdered ? last : undefined
      if (!list) {
        list = { type: 'list', ordered: isOrdered, items: [] }
        blocks.push(list)
      }
      const text = itemText
      const task = isOrdered ? null : TASK.exec(text)
      list.items.push(
        task
          ? { checked: task[1] !== ' ', inlines: parseInline(task[2]) }
          : { checked: null, inlines: parseInline(text) },
      )
      continue
    }

    if (line.startsWith('>')) {
      flush()
      const text = line.replace(/^>\s?/, '')
      const last = blocks.at(-1)
      if (last?.type === 'quote') last.inlines.push({ kind: 'text', text: ' ' }, ...parseInline(text))
      else blocks.push({ type: 'quote', inlines: parseInline(text) })
      continue
    }

    // An indented line right after a list item continues that item.
    const last = blocks.at(-1)
    const lastItem = last?.type === 'list' ? last.items.at(-1) : undefined
    if (!paragraph.length && lastItem && /^\s+\S/.test(line)) {
      lastItem.inlines.push({ kind: 'text', text: ' ' }, ...parseInline(line.trim()))
      continue
    }
    paragraph.push(line.trim())
  }
  flush()
  return blocks
}

/** The last one is a formula. No space inside its dollar signs: "$5 and $10" are prices. */
const INLINE =
  /\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|\[([^\]]+)\]\(([^)\s]+)\)|\*[^*\s][^*]*\*|_[^_\s][^_]*_|(?<![\w$\\])\$(?=[^\s$])[^$\n]*[^\s$\\]\$(?![\w$])/g

export function parseInline(text: string): Inline[] {
  const result: Inline[] = []
  const pattern = new RegExp(INLINE.source, 'g')
  let index = 0
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > index) result.push({ kind: 'text', text: text.slice(index, match.index) })
    const token = match[0]
    const [, label, href] = match
    if (token.startsWith('**') || token.startsWith('__')) {
      result.push({ kind: 'bold', text: token.slice(2, -2) })
    } else if (token.startsWith('`')) {
      result.push({ kind: 'code', text: token.slice(1, -1) })
    } else if (token.startsWith('$')) {
      result.push({ kind: 'math', text: token.slice(1, -1) })
    } else if (label !== undefined && href !== undefined) {
      result.push(isSafeHref(href) ? { kind: 'link', text: label, href } : { kind: 'text', text: label })
    } else {
      result.push({ kind: 'italic', text: token.slice(1, -1) })
    }
    index = match.index + token.length
  }
  if (index < text.length) result.push({ kind: 'text', text: text.slice(index) })
  return result
}

/** Only web links and links inside the app; never javascript: and the like. */
export function isSafeHref(href: string): boolean {
  if (href.startsWith('/')) return !href.startsWith('//')
  return /^https?:\/\//i.test(href) && URL.canParse(href)
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function inlineHtml(inlines: Inline[]): string {
  return inlines
    .map((inline) => {
      if (inline.kind === 'code') return `<code>${escapeHtml(inline.text)}</code>`
      if (inline.kind === 'math') {
        // Only papers have formulas; other documents keep the text inside.
        const latex = escapeHtml(inline.text)
        return `<span data-math="${latex}">$${latex}$</span>`
      }
      const text = citesToHtml(escapeHtml(inline.text))
      switch (inline.kind) {
        case 'bold':
          return `<strong>${text}</strong>`
        case 'italic':
          return `<em>${text}</em>`
        case 'link':
          // Links in a document are whole addresses, so they also work when copied elsewhere.
          return `<a href="${escapeHtml(new URL(inline.href, window.location.origin).href)}">${text}</a>`
        default:
          return text
      }
    })
    .join('')
}

/** As features/editor/resume-entry.ts reads it; null if the line is an ordinary heading. */
function entryHtml(inlines: Inline[]): string | null {
  const entry = parseEntryLine(inlines.map(({ text }) => text).join(''))
  if (!entry) return null
  const fields = ENTRY_FIELDS.map((field) => `data-${field}="${escapeHtml(entry[field])}"`)
  const title = `<div class="entry-title">${escapeHtml(entry.title)}</div>`
  return `<div data-type="${ENTRY_NODE}" ${fields.join(' ')}>${title}</div>`
}

/**
 * HTML the editor can insert (it keeps only what its schema allows). A single paragraph comes
 * back as inline content, so replacing words inside a sentence does not split it. `entries`: for a
 * resume, where "### Engineer | Acme | Pune | 2022 – 2024" is an entry and not a heading.
 */
export function markdownToHtml(source: string, { entries = false } = {}): string {
  const blocks = parseMarkdown(source)
  const only = blocks.length === 1 ? blocks[0] : undefined
  if (only?.type === 'paragraph') return inlineHtml(only.inlines)

  return blocks
    .map((block) => {
      switch (block.type) {
        case 'heading': {
          const entry = entries && block.level > 1 ? entryHtml(block.inlines) : null
          return entry ?? `<h${block.level}>${inlineHtml(block.inlines)}</h${block.level}>`
        }
        case 'paragraph':
          return `<p>${inlineHtml(block.inlines)}</p>`
        case 'quote':
          return `<blockquote><p>${inlineHtml(block.inlines)}</p></blockquote>`
        case 'code':
          return `<pre><code>${escapeHtml(block.text)}</code></pre>`
        case 'math': {
          const latex = escapeHtml(block.latex)
          return `<div data-equation="${latex}">$$${latex}$$</div>`
        }
        case 'rule':
          return '<hr>'
        case 'table': {
          const row = (tag: 'th' | 'td', cells: Inline[][]) =>
            `<tr>${cells.map((cell) => `<${tag}><p>${inlineHtml(cell)}</p></${tag}>`).join('')}</tr>`
          // Every row as wide as the header, whatever the model wrote.
          const rows = block.rows.map((cells) =>
            row('td', block.header.map((_, index) => cells[index] ?? [])),
          )
          return `<table><tbody>${row('th', block.header)}${rows.join('')}</tbody></table>`
        }
        case 'list': {
          if (block.items.some((item) => item.checked !== null)) {
            const items = block.items
              .map(
                (item) =>
                  `<li data-type="taskItem" data-checked="${item.checked === true}"><p>${inlineHtml(item.inlines)}</p></li>`,
              )
              .join('')
            return `<ul data-type="taskList">${items}</ul>`
          }
          const tag = block.ordered ? 'ol' : 'ul'
          const items = block.items.map((item) => `<li><p>${inlineHtml(item.inlines)}</p></li>`).join('')
          return `<${tag}>${items}</${tag}>`
        }
      }
    })
    .join('')
}

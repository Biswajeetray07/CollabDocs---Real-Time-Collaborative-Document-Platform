import type { JSONContent } from '@tiptap/react'
import { CITATION_NODE, readCites, type Cite } from './cites'
import { paperFormats } from './formats'
import { latexMath, latexRange, latexText, latexUrl } from './latex-text'
import { EQUATION_NODE, MATH_NODE } from './math'
import { labelNodes, textOf } from './numbering'
import type { PaperFormat } from './types'

/*
 * The text of a paper in LaTeX. Numbers are left to LaTeX, which counts sections, tables and
 * citations itself. A new node type needs a case in block().
 */

const tex = String.raw

const SECTIONS = ['section', 'subsection', 'subsubsection']
const LIST_COUNTERS = ['enumi', 'enumii', 'enumiii', 'enumiv']

/** From the inside out. */
const MARKS: [mark: string, command: string][] = [
  ['code', 'texttt'],
  ['bold', 'textbf'],
  ['italic', 'textit'],
  ['underline', 'uline'],
  ['strike', 'sout'],
]

/** Most characters in a row of a table that is not wrapped: in a column, and across the page. */
const COLUMN_WIDTH = 45
const PAGE_WIDTH = 80

/** Where a block sits. */
interface Place {
  /** How many numbered lists it is in. */
  numberedLists: number
  inTable: boolean
}

export const environment = (name: string, body: string) =>
  `\\begin{${name}}\n${body}\n\\end{${name}}`

/** Pages in brackets, for a citation: "[p.~5]", or just "[5]" where the style adds the "p." */
function pageOption(page: string, withWord: boolean): string {
  if (!page) return ''
  const word = /[-–—,]/.test(page) ? 'pp.~' : 'p.~'
  return `[${withWord ? word : ''}${latexRange(page)}]`
}

function citation(cites: Cite[], format: PaperFormat): string {
  if (cites.length === 0) return ''
  const hasNames = format === 'APA' || format === 'MLA'
  const command = { IEEE: 'cite', ACM: 'cite', LNCS: 'cite', APA: 'parencite', MLA: 'autocite' }[
    format
  ]
  if (cites.every(({ page }) => !page)) {
    return `\\${command}{${cites.map(({ id }) => id).join(',')}}`
  }
  const each = cites.map(({ id, page }) => `${pageOption(page, !hasNames)}{${id}}`)
  if (!hasNames) return each.map((cite) => `\\${command}${cite}`).join(', ')
  // One pair of parentheses around several. The outer braces show LaTeX where the list ends.
  return each.length === 1 ? `\\${command}${each[0]}` : `{\\${command}s${each.join('')}}`
}

/** `lineBreak`: what a line break inside the paragraph becomes. */
function inline(nodes: JSONContent[] = [], format: PaperFormat, lineBreak = '\\newline\n'): string {
  return nodes
    .map((node) => {
      if (node.type === 'hardBreak') return lineBreak
      if (node.type === CITATION_NODE) return citation(readCites(node.attrs?.cites), format)
      if (node.type === MATH_NODE) return `$${latexMath(textOf(node))}$`
      const mark = (type: string) => node.marks?.find((candidate) => candidate.type === type)
      const text = MARKS.reduce(
        (inner, [type, command]) => (mark(type) ? `\\${command}{${inner}}` : inner),
        latexText(node.text ?? ''),
      )
      const href = String(mark('link')?.attrs?.href ?? '')
      if (!/^(https?:|mailto:)/i.test(href)) return text
      // An address printed as it is can be broken over lines.
      return node.text === href ? `\\url{${latexUrl(href)}}` : `\\href{${latexUrl(href)}}{${text}}`
    })
    .join('')
}

/** For titles and captions, which stay in one paragraph. */
const oneLine = (node: JSONContent, format: PaperFormat) =>
  inline(node.content, format, ' ').trim()

/**
 * Gives each heading its command, by how deep it is: sections can start at any heading level. And
 * marks the equations that have a number.
 */
function withCommands(nodes: JSONContent[], format: PaperFormat): JSONContent[] {
  const labels = labelNodes(nodes, format)
  const levels: number[] = []
  return nodes.map((node, index) => {
    if (node.type === EQUATION_NODE) return { ...node, attrs: { ...node.attrs, isNumbered: true } }
    if (node.type !== 'heading' || !textOf(node).trim()) return node
    const level = Number(node.attrs?.level) || 1
    while ((levels.at(-1) ?? 0) >= level) levels.pop()
    levels.push(level)
    const depth = levels.length
    // "Acknowledgments" and the like: no number where others at this depth have one.
    const star = !labels[index] && depth <= paperFormats[format].numberedLevels ? '*' : ''
    return { ...node, attrs: { ...node.attrs, command: `${SECTIONS[depth - 1]}${star}` } }
  })
}

// ── Tables ──────────────────────────────────────────────────────────────────

interface Cell {
  /** None where a cell from a row above reaches down. */
  node: JSONContent | null
  columns: number
}

/** The rows with a cell in every column, also below cells that span several rows. */
function rowsOf(table: JSONContent): Cell[][] {
  /** By column: how many more rows the cell above takes. */
  const taken: number[] = []
  return (table.content ?? []).map((row) => {
    const cells: Cell[] = []
    let column = 0
    const passTaken = () => {
      while (taken[column] > 0) {
        taken[column] -= 1
        cells.push({ node: null, columns: 1 })
        column += 1
      }
    }
    for (const node of row.content ?? []) {
      passTaken()
      const columns = Number(node.attrs?.colspan) || 1
      const below = (Number(node.attrs?.rowspan) || 1) - 1
      cells.push({ node, columns })
      for (let index = 0; index < columns; index += 1) taken[column + index] = below
      column += columns
    }
    passTaken()
    return cells
  })
}

/** Whether every cell is a short piece of text, so the table can be as wide as its text. */
function isCompact(rows: Cell[][], columns: number, limit: number): boolean {
  const widths = Array.from({ length: columns }, () => 0)
  for (const row of rows) {
    let column = 0
    for (const cell of row) {
      const [first, ...rest] = cell.node?.content ?? []
      const isLine = !first || first.type === 'paragraph'
      const hasBreak = first?.content?.some(({ type }) => type === 'hardBreak')
      if (rest.length > 0 || !isLine || hasBreak) return false
      const width = (first ? textOf(first).length : 0) / cell.columns
      for (let index = 0; index < cell.columns; index += 1) {
        widths[column + index] = Math.max(widths[column + index], width)
      }
      column += cell.columns
    }
  }
  return widths.reduce((sum, width) => sum + width + 2, 0) <= limit
}

function table(node: JSONContent, caption: JSONContent | null, format: PaperFormat): string {
  const rows = rowsOf(node)
  const columns = Math.max(
    1,
    ...rows.map((row) => row.reduce((sum, cell) => sum + cell.columns, 0)),
  )
  const hasTwoColumns = format === 'IEEE' || format === 'ACM'
  // On a page with two columns, a table with many is set across both.
  const isWide = hasTwoColumns && caption !== null && columns > 4
  const compact = isCompact(rows, columns, hasTwoColumns && !isWide ? COLUMN_WIDTH : PAGE_WIDTH)
  /** Wrapped text, in an equal share of the width. */
  const share = (count: number) =>
    tex`>{\raggedright\arraybackslash}p{\dimexpr\linewidth*${count}/${columns}-2\tabcolsep\relax}`

  const cellText = (cell: Cell) => {
    const place = { numberedLists: 0, inTable: true }
    // LaTeX would take a star at the start of a row for part of the command before it.
    const text = blocks(cell.node?.content, format, place).replace(/^\*/, '{}*')
    if (cell.columns === 1) return text
    return `\\multicolumn{${cell.columns}}{${compact ? 'l' : share(cell.columns)}}{${text}}`
  }
  const lines = rows.map((row) => `${row.map(cellText).join(' & ')} \\\\`)
  const firstBodyRow = rows.findIndex((row) =>
    row.some((cell) => cell.node !== null && cell.node.type !== 'tableHeader'),
  )
  if (firstBodyRow > 0) lines.splice(firstBodyRow, 0, '\\midrule')

  const made = [
    `\\begin{tabular}{*{${columns}}{${compact ? 'l' : share(1)}}}`,
    '\\toprule',
    ...lines,
    '\\bottomrule',
    '\\end{tabular}',
  ].join('\n')
  if (!caption) return environment('center', made)

  const name = isWide ? 'table*' : 'table'
  return [
    `\\begin{${name}}[${format === 'IEEE' || isWide ? '!t' : '!htb'}]`,
    `\\caption{${oneLine(caption, format)}}`,
    // The student formats have their tables at the left.
    ...(format === 'APA' || format === 'MLA' ? ['\\raggedright'] : ['\\centering']),
    made,
    `\\end{${name}}`,
  ].join('\n')
}

// ── Blocks ──────────────────────────────────────────────────────────────────

function block(node: JSONContent, format: PaperFormat, place: Place): string {
  const { content = [], attrs } = node
  switch (node.type) {
    case 'paragraph':
    case 'tableCaption':
      return inline(content, format).trim()
    case 'heading': {
      const title = oneLine(node, format)
      return title && `\\${String(attrs?.command ?? 'textbf')}{${title}}`
    }
    case EQUATION_NODE:
      return environment(attrs?.isNumbered ? 'equation' : 'equation*', latexMath(textOf(node)))
    case 'bulletList':
    case 'orderedList':
    case 'taskList':
      return list(node, format, place)
    case 'blockquote':
      return environment('quote', blocks(content, format, place))
    case 'codeBlock':
      return code(textOf(node), place)
    case 'horizontalRule':
      return tex`\noindent\rule{\linewidth}{0.4pt}`
    case 'table':
      return table(node, null, format)
    default:
      return blocks(content, format, place)
  }
}

function list(node: JSONContent, format: PaperFormat, place: Place): string {
  const items = node.content ?? []
  if (items.length === 0) return ''
  const isNumbered = node.type === 'orderedList'
  const inside = { ...place, numberedLists: place.numberedLists + (isNumbered ? 1 : 0) }
  const lines = items.map((item) => {
    const box = item.attrs?.checked ? '[{[}x{]}]' : '[{[}~{]}]'
    return `\\item${node.type === 'taskList' ? box : ''} ${blocks(item.content, format, inside)}`
  })
  const start = Number(node.attrs?.start) || 1
  const counter = LIST_COUNTERS[place.numberedLists]
  if (isNumbered && start !== 1 && counter) {
    lines.unshift(`\\setcounter{${counter}}{${start - 1}}`)
  }
  return environment(isNumbered ? 'enumerate' : 'itemize', lines.join('\n'))
}

/** Printed exactly as typed. LaTeX does not allow that inside a table. */
function code(text: string, place: Place): string {
  if (place.inTable) {
    return text
      .split('\n')
      .map((line) => `\\texttt{${latexText(line)}}`)
      .join('\\newline\n')
  }
  const lines = text.replaceAll('\t', '    ').replaceAll('\\end{verbatim}', '\\end {verbatim}')
  return environment('verbatim', lines)
}

function blocks(nodes: JSONContent[] = [], format: PaperFormat, place: Place): string {
  const write = (node: JSONContent, index: number) => {
    // A caption is written together with the table below it.
    if (node.type === 'tableCaption' && nodes[index + 1]?.type === 'table') return ''
    const above = nodes[index - 1]
    if (node.type === 'table' && above?.type === 'tableCaption') return table(node, above, format)
    return block(node, format, place)
  }
  let made = ''
  let isAfterEquation = false
  nodes.forEach((node, index) => {
    const text = write(node, index)
    if (!text) return
    const isEquation = node.type === EQUATION_NODE
    // An empty line starts a paragraph, but the text around an equation goes on through it.
    if (made) made += isEquation || isAfterEquation ? '\n' : '\n\n'
    made += text
    isAfterEquation = isEquation
  })
  return made
}

/**
 * Parts of one paper, one after the other. Together, because whether a heading has a number
 * depends on those before it.
 */
export function latexParts(parts: JSONContent[][], format: PaperFormat): string[] {
  const nodes = withCommands(parts.flat(), format)
  let start = 0
  return parts.map(({ length }) => {
    const own = nodes.slice(start, start + length)
    start += length
    return blocks(own, format, { numberedLists: 0, inTable: false })
  })
}

import type { JSONContent } from '@tiptap/react'
import {
  AlignmentType,
  Document,
  Header,
  Packer,
  PageNumber,
  Paragraph,
  SectionType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
  type IParagraphOptions,
  type ISectionOptions,
} from 'docx'
import { clean, NO_LINES, PAPER_STYLES, TOP, wordWriter } from '@/features/editor/export-word'
import { withCitations } from './citations'
import { paperFormats } from './formats'
import { EQUATION_NODE } from './math'
import { textOf, withLabels } from './numbering'
import { distinct, joinNames, splitPaper, surname, withoutIntroductionHeading } from './paper-parts'
import type { PaperAuthor, PaperDetails, PaperFormat } from './types'
import { CODE_FONT, PAGE_LOOKS, twips, wordStyles } from './word-styles'

/*
 * A paper as a Word file with the pages of its format: the same parts in the same order as
 * build-paper.ts, in Word's own columns and styles, so it can be worked on further there.
 */

type Block = Paragraph | Table

/** IEEE and ACM print the authors side by side. */
const AUTHORS_IN_A_ROW = 3

// ── The text, before it is written ──────────────────────────────────────────

const text = (value: string, mark?: string): JSONContent => ({
  type: 'text',
  text: value,
  ...(mark && { marks: [{ type: mark }] }),
})

const heading = (title: string): JSONContent => ({
  type: 'heading',
  attrs: { level: 1 },
  content: [text(title)],
})

const withMark = (nodes: JSONContent[] = [], type: string): JSONContent[] =>
  nodes.map((node) =>
    node.type === 'text' ? { ...node, marks: [...(node.marks ?? []), { type }] } : node,
  )

/** The first block starts with this name, in the same line. */
function named(blocks: JSONContent[], label: JSONContent): JSONContent[] {
  const [first, ...rest] = blocks
  if (first?.type !== 'paragraph') return blocks
  return [{ ...first, content: [label, ...(first.content ?? [])] }, ...rest]
}

function onNewPage([first, ...rest]: JSONContent[]): JSONContent[] {
  return first ? [{ ...first, attrs: { ...first.attrs, startsPage: true } }, ...rest] : []
}

/**
 * What depends on the block above or below: third-level headings that start their paragraph, and
 * the paragraphs whose first line is not indented.
 */
export function setText(nodes: JSONContent[], format: PaperFormat): JSONContent[] {
  const { runInEnd } = paperFormats[format]
  const isRunIn = (node?: JSONContent, below?: JSONContent) =>
    runInEnd !== null &&
    node?.type === 'heading' &&
    node.attrs?.level === 3 &&
    textOf(node).trim() !== '' &&
    below?.type === 'paragraph'

  return nodes.flatMap((node, index) => {
    const above = nodes[index - 1]
    if (isRunIn(node, nodes[index + 1])) return []
    if (node.type === 'tableCaption' && format === 'APA') {
      // Only the caption, not "Table 1" and the line break after it.
      const [number, lineBreak, ...caption] = node.content ?? []
      return [{ ...node, content: [number, lineBreak, ...withMark(caption, 'italic')] }]
    }
    if (node.type !== 'paragraph') return [node]

    if (isRunIn(above, node)) {
      const mark = format === 'LNCS' ? 'bold' : 'italic'
      const end = /[.:!?]$/.test(textOf(above).trim()) ? ' ' : `${runInEnd} `
      const start = withMark([...(above.content ?? []), text(end)], mark)
      return [
        {
          ...node,
          attrs: { ...node.attrs, isFlush: format !== 'IEEE' },
          content: [...start, ...(node.content ?? [])],
        },
      ]
    }
    const isFlush =
      above?.type === EQUATION_NODE ||
      (above?.type === 'heading' && (format === 'ACM' || format === 'LNCS'))
    return [isFlush ? { ...node, attrs: { ...node.attrs, isFlush } } : node]
  })
}

// ── Title and authors ───────────────────────────────────────────────────────

type TextStyleId = 'Title' | (typeof PAPER_STYLES)[keyof typeof PAPER_STYLES]

const run = (value: string) => new TextRun(clean(value))

const line = (style: TextStyleId, value: string, options: IParagraphOptions = {}) =>
  new Paragraph({ style, children: [run(value)], ...options })

const lines = (style: TextStyleId, values: string[]) =>
  values.filter(Boolean).map((value) => line(style, value))

/** Side by side, in a table without lines: one for each row, so that every row is centred. */
function authorRows(authors: PaperAuthor[], width: number, gap: () => Paragraph): Block[] {
  const rows: Block[] = []
  for (let start = 0; start < authors.length; start += AUTHORS_IN_A_ROW) {
    const row = authors.slice(start, start + AUTHORS_IN_A_ROW)
    const share = Math.floor(width / row.length)
    const cells = row.map(
      ({ name, affiliation, email }) =>
        new TableCell({
          width: { size: share, type: WidthType.DXA },
          children: [
            line(PAPER_STYLES.author, name),
            ...lines(PAPER_STYLES.affiliation, [affiliation]),
            ...lines(PAPER_STYLES.email, [email]),
          ],
        }),
    )
    rows.push(
      new Table({
        columnWidths: row.map(() => share),
        width: { size: share * row.length, type: WidthType.DXA },
        borders: NO_LINES,
        rows: [new TableRow({ cantSplit: true, children: cells })],
      }),
      gap(),
    )
  }
  return rows
}

/** Springer: names in one line. With several universities, a small number says who is where. */
function springerAuthors(authors: PaperAuthor[]): Paragraph[] {
  if (authors.length === 0) return []
  const places = distinct(authors.map(({ affiliation }) => affiliation))
  const number = (place: string) =>
    place && places.length > 1
      ? [new TextRun({ text: String(places.indexOf(place) + 1), superScript: true })]
      : []
  const names = authors.flatMap(({ name, affiliation }, index) => {
    const isLast = index === authors.length - 1
    const before = index === 0 ? '' : isLast ? ' and ' : ', '
    return [run(before + name), ...number(affiliation)]
  })
  return [
    new Paragraph({ style: PAPER_STYLES.author, children: names }),
    ...places.map(
      (place) =>
        new Paragraph({
          style: PAPER_STYLES.affiliation,
          children: [...number(place), run(` ${place}`)],
        }),
    ),
    ...lines(PAPER_STYLES.email, [distinct(authors.map(({ email }) => email)).join(', ')]),
    // Room above the abstract.
    new Paragraph({}),
  ]
}

// ── The file ────────────────────────────────────────────────────────────────

/** Student papers have the page number at the top right; publishers add their own to the others. */
function pageHeader(format: PaperFormat, author = ''): Header | undefined {
  if (format !== 'APA' && format !== 'MLA') return undefined
  const before = format === 'MLA' && author ? `${clean(surname(author))} ` : ''
  return new Header({
    children: [
      new Paragraph({
        alignment: AlignmentType.RIGHT,
        spacing: { line: 240 },
        children: [new TextRun({ children: [before, PageNumber.CURRENT] })],
      }),
    ],
  })
}

export function paperDocument(name: string, details: PaperDetails, doc: JSONContent): Document {
  const { format, authors, keywords, instructor, course, dueDate } = details
  const { page, margins, columns, hasGrid, isDoubleSpaced } = PAGE_LOOKS[format]
  const [top, right, bottom, left] = margins.map(twips)
  const pageWidth = twips(page.width) - left - right
  const gapWidth = twips(columns.gap)

  const { blocks, gap, lists } = wordWriter({
    width: Math.floor((pageWidth - gapWidth * (columns.count - 1)) / columns.count),
    listStep: isDoubleSpaced ? 720 : 400,
    codeFont: CODE_FONT,
    isPaper: true,
    hasGrid,
  })
  const write = (nodes: JSONContent[], style: string = PAPER_STYLES.text): Block[] =>
    setText(nodes, format).flatMap((node) => blocks(node, { ...TOP, style }))

  const parts = splitPaper(withCitations(doc, details))
  // Numbered together: a table among the references counts on from those in the text.
  const numbered = withLabels({ content: [...parts.body, ...parts.references] }, format).content ?? []
  const body = numbered.slice(0, parts.body.length)
  const references = numbered.slice(parts.body.length)

  const title = (options?: IParagraphOptions) => line('Title', name, options)
  const names = authors.map((author) => author.name)
  const keywordsLine = (label: JSONContent, separator: string): JSONContent[] =>
    keywords.length === 0
      ? []
      : [{ type: 'paragraph', content: [label, text(keywords.join(separator))] }]

  /** Across the whole page, above the columns. */
  let front: Block[] = []
  let flow: Block[]
  switch (format) {
    case 'IEEE': {
      front = [title(), ...authorRows(authors, pageWidth, gap)]
      const abstract = [
        ...named(parts.abstract, text('Abstract—', 'italic')),
        ...keywordsLine(text('Index Terms—', 'italic'), ', '),
      ]
      flow = [...write(abstract, PAPER_STYLES.abstract), ...write([...body, ...references])]
      break
    }
    case 'ACM': {
      front = [title(), ...authorRows(authors, pageWidth, gap)]
      flow = write([
        ...(parts.abstract.length > 0 ? [heading('Abstract'), ...parts.abstract] : []),
        ...(keywords.length > 0 ? [heading('Keywords'), ...keywordsLine(text(''), ', ')] : []),
        ...body,
        ...references,
      ])
      break
    }
    case 'LNCS': {
      const abstract = [
        ...named(parts.abstract, text('Abstract. ', 'bold')),
        ...keywordsLine(text('Keywords: ', 'bold'), ' · '),
      ]
      flow = [
        title(),
        ...springerAuthors(authors),
        ...write(abstract, PAPER_STYLES.abstract),
        ...write([...body, ...references]),
      ]
      break
    }
    case 'APA': {
      const places = distinct(authors.map(({ affiliation }) => affiliation))
      flow = [
        // The title page: in the upper half, with an empty line below the title.
        title({ spacing: { before: twips(96), after: twips(24) } }),
        ...lines(PAPER_STYLES.author, [
          joinNames(names, true),
          ...places,
          course,
          instructor,
          dueDate,
        ]),
        ...(parts.abstract.length > 0
          ? [
              ...write(onNewPage([heading('Abstract')])),
              ...write(parts.abstract, PAPER_STYLES.abstract),
              ...write(keywordsLine(text('Keywords: ', 'italic'), ', ')),
            ]
          : []),
        title({ pageBreakBefore: true }),
        ...write(withoutIntroductionHeading(body)),
        ...write(onNewPage(references)),
      ]
      break
    }
    case 'MLA':
      // MLA papers have no abstract and no keywords.
      flow = [
        ...lines(PAPER_STYLES.author, [...names, instructor, course, dueDate]),
        title(),
        ...write(body),
        ...(references.length > 0
          ? [line('Title', 'Works Cited', { pageBreakBefore: true }), ...write(references.slice(1))]
          : []),
      ]
      break
  }

  const header = pageHeader(format, authors[0]?.name)
  const paper = {
    size: { width: twips(page.width), height: twips(page.height) },
    margin: { top, right, bottom, left, header: 720, footer: 720 },
  }
  const sections: ISectionOptions[] = [
    {
      headers: header && { default: header },
      properties: {
        page: paper,
        ...(front.length > 0 && { type: SectionType.CONTINUOUS }),
        ...(columns.count > 1 && {
          column: { count: columns.count, space: gapWidth, equalWidth: true },
        }),
      },
      // Word wants at least one paragraph.
      children: flow.length > 0 ? flow : [new Paragraph({})],
    },
  ]
  if (front.length > 0) sections.unshift({ properties: { page: paper }, children: front })

  return new Document({
    title: clean(name),
    creator: clean(names.join(', ')) || 'CollabDocs',
    keywords: clean(keywords.join(', ')),
    styles: wordStyles(format),
    numbering: { config: lists },
    hyphenation: { autoHyphenation: columns.count > 1 || format === 'LNCS' },
    // Or a line that ends with Shift+Enter would be stretched to the edge.
    compatibility: { doNotExpandShiftReturn: true },
    sections,
  })
}

export const paperToWord = (name: string, details: PaperDetails, doc: JSONContent): Promise<Blob> =>
  Packer.toBlob(paperDocument(name, details, doc))

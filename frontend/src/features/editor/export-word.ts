import type { JSONContent } from '@tiptap/react'
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  HeadingLevel,
  LevelFormat,
  LineRuleType,
  Packer,
  Paragraph,
  ShadingType,
  Tab,
  Table,
  TableCell,
  TableRow,
  TabStopType,
  TextRun,
  WidthType,
  type IParagraphOptions,
  type IRunOptions,
  type ParagraphChild,
} from 'docx'
import { latexToMath, Math as WordMath } from 'docx/math'
import { EQUATION_NODE, MATH_NODE } from '@/features/paper/math'
import { PRIORITIES, progressText, readRequirement, STATUSES } from '@/features/prd/requirements'
import { ENTRY_NODE, readEntry, type EntryField } from '@/features/resume/entries'
import { openableUrl } from './clean-url'

/*
 * The document as a Word file, built in the browser from the editor's JSON. Loaded only when
 * someone exports (it brings the docx library). A new node type needs a case in blocks().
 * Research papers have the pages and styles of their format (features/paper/word.ts), and resumes
 * those of their design (features/resume/word.ts).
 */

/** How the text is set. Lengths are in twentieths of a point, as everywhere in Word. */
export interface WordLook {
  /** Of a line of text: of a column, where there are several. */
  width: number
  /** One step of list indentation. */
  listStep: number
  codeFont: string
  /** Black on white, with the space around things left to the styles of its format. */
  isPaper: boolean
  /** Tables have lines around every cell, instead of only above and below. */
  hasGrid: boolean
  /** Resumes: the jobs, degrees and projects. */
  entry?: EntryLook
}

/** How a resume's entries are set. Their title is bold. */
export interface EntryLook extends Record<EntryField, IRunOptions> {
  /** Everything on one line, instead of the organisation and place below. */
  isOneLine: boolean
  /** Space above. */
  before: number
}

const ENTRY_LOOK: EntryLook = {
  isOneLine: false,
  before: 120,
  organisation: { italics: true },
  place: { italics: true },
  dates: {},
}

const DOCUMENT_LOOK: WordLook = {
  // An A4 page with Word's normal margins.
  width: 9026,
  listStep: 720,
  codeFont: 'Consolas',
  isPaper: false,
  hasGrid: true,
}

/** The styles a paper has beside Word's own (Title, Heading 1, Caption...). */
export const PAPER_STYLES = {
  text: 'PaperText',
  author: 'PaperAuthor',
  affiliation: 'PaperAffiliation',
  email: 'PaperEmail',
  abstract: 'PaperAbstract',
  table: 'PaperTable',
  code: 'PaperCode',
  reference: 'PaperReference',
} as const

/** Number, text, priority and status of requirements; together the width of a document. */
const REQUIREMENT_COLUMNS = [800, 5626, 1200, 1400]
/** Room for the number or bullet of a list item. */
const MARKER = 360
/** Word has nine list levels. */
const MAX_LIST_LEVEL = 8

const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3]
const INK = '151516'
const LINE = 'D6D7DA'
const WASH = 'F3F3F5'

const NO_LINE = { style: BorderStyle.NONE }
const BLACK_LINE = { style: BorderStyle.SINGLE, size: 4, color: '000000' }
export const NO_LINES = {
  top: NO_LINE,
  bottom: NO_LINE,
  left: NO_LINE,
  right: NO_LINE,
  insideHorizontal: NO_LINE,
  insideVertical: NO_LINE,
}

/** Where a block sits: inside lists, a quote or a table's header. */
export interface Place {
  listLevel: number
  indent: number
  quote: boolean
  bold: boolean
  /** Of paragraphs; Word's normal style without one. */
  style?: string
}

export const TOP: Place = { listLevel: 0, indent: 0, quote: false, bold: false }

/** Numbering of one list. Each has its own, so each starts from its own first number. */
function numberedList(reference: string, start: number) {
  return {
    reference,
    levels: Array.from({ length: MAX_LIST_LEVEL + 1 }, (_, level) => ({
      level,
      format: LevelFormat.DECIMAL,
      text: `%${level + 1}.`,
      alignment: AlignmentType.START,
      start,
    })),
  }
}

/** Turns text into Word's paragraphs and tables. The file needs `lists` once all is written. */
export function wordWriter(look: WordLook) {
  const lists: ReturnType<typeof numberedList>[] = []
  const { isPaper } = look

  function blocks(node: JSONContent, place: Place): (Paragraph | Table)[] {
    const children = node.content ?? []
    switch (node.type) {
      case 'heading':
        return [
          paragraph(node, place, {
            style: undefined,
            heading: HEADINGS[Number(node.attrs?.level) - 1] ?? HeadingLevel.HEADING_3,
            spacing: undefined,
          }),
        ]
      case 'bulletList':
      case 'orderedList':
      case 'taskList':
        return list(node, { ...place, style: undefined })
      case 'blockquote':
        return children.flatMap((child) => blocks(child, { ...place, quote: true, style: undefined }))
      case 'codeBlock':
        return [codeBlock(node, place)]
      case 'horizontalRule':
        return [
          new Paragraph({
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: LINE } },
          }),
        ]
      case 'table':
        return [table(children), gap()]
      case 'requirementList':
        return [...requirements(children, place), gap()]
      case 'tableCaption':
        // On the same page as its table.
        return [paragraph(node, place, { style: 'Caption', spacing: undefined, keepNext: true })]
      case ENTRY_NODE:
        return resumeEntry(node, place)
      case EQUATION_NODE: {
        // In the middle of the line, with its number at the end (features/paper/numbering.ts).
        const label = node.attrs?.label as string | undefined
        return [
          paragraph(node, place, {
            style: undefined,
            children: [
              new TextRun({ children: [new Tab()] }),
              formula(node),
              ...(label ? [new TextRun({ children: [new Tab(), label] })] : []),
            ],
            // Justified, Word would pull the formula and its number apart.
            alignment: AlignmentType.LEFT,
            spacing: { before: 120, after: 120 },
            tabStops: [
              { type: TabStopType.CENTER, position: Math.round(look.width / 2) },
              { type: TabStopType.RIGHT, position: look.width },
            ],
          }),
        ]
      }
      case 'reference': {
        // Its number in the margin (features/paper/citations.ts).
        const label = node.attrs?.label as string | null
        const number = label ? [new TextRun({ children: [label, new Tab()] })] : []
        return [
          paragraph(node, place, {
            style: PAPER_STYLES.reference,
            children: [...number, ...inlines(node, place)],
          }),
        ]
      }
      case 'paragraph':
        return [paragraph(node, place)]
      default:
        return children.flatMap((child) => blocks(child, place))
    }
  }

  /** Keeps the text after a table off it, and two tables apart. */
  const gap = () =>
    new Paragraph(isPaper ? { spacing: { line: 120, lineRule: LineRuleType.EXACT } } : {})

  function indentOf(node: JSONContent, place: Place): IParagraphOptions['indent'] {
    // Papers indent the first line of a paragraph, but not of every one.
    if (node.attrs?.isFlush) return { firstLine: 0 }
    if (isPaper && place.quote) return { left: place.indent + MARKER, right: MARKER }
    return place.indent ? { left: place.indent } : undefined
  }

  function paragraph(
    node: JSONContent,
    place: Place,
    options: IParagraphOptions = {},
  ): Paragraph {
    return new Paragraph({
      style: place.style,
      children: inlines(node, place),
      spacing: isPaper ? undefined : { after: 120 },
      indent: indentOf(node, place),
      pageBreakBefore: node.attrs?.startsPage ? true : undefined,
      border:
        place.quote && !isPaper
          ? { left: { style: BorderStyle.SINGLE, size: 18, space: 10, color: LINE } }
          : undefined,
      ...options,
    })
  }

  /** Title and dates on one line, organisation and place on the next; or all of it on one. */
  function resumeEntry(node: JSONContent, place: Place): Paragraph[] {
    const { isOneLine, before, ...looks } = look.entry ?? ENTRY_LOOK
    const fields = readEntry(node.attrs)
    const field = (name: EntryField, separator = '') =>
      fields[name] ? [new TextRun({ ...looks[name], text: separator + clean(fields[name]) })] : []
    const row = (left: ParagraphChild[], right: TextRun[], options: IParagraphOptions) =>
      new Paragraph({
        children: [
          ...left,
          ...(right.length > 0 ? [new TextRun({ children: [new Tab()] }), ...right] : []),
        ],
        tabStops: [{ type: TabStopType.RIGHT, position: look.width }],
        ...options,
      })

    const title = inlines(node, { ...place, bold: true })
    // On the same page as its first bullet.
    const last = { keepNext: Boolean(node.attrs?.hasTextBelow) }
    if (isOneLine) {
      const left = [...title, ...field('organisation', title.length > 0 ? ', ' : '')]
      const right = [...field('place'), ...field('dates', fields.place ? ' · ' : '')]
      return [row(left, right, { spacing: { before }, ...last })]
    }
    if (!fields.organisation && !fields.place) {
      return [row(title, field('dates'), { spacing: { before }, ...last })]
    }
    return [
      row(title, field('dates'), { spacing: { before, after: 0 }, keepNext: true }),
      row(field('organisation'), field('place'), last),
    ]
  }

  function codeBlock(node: JSONContent, place: Place): Paragraph {
    const text = (node.content ?? []).map((child) => child.text ?? '').join('')
    return new Paragraph({
      style: isPaper ? PAPER_STYLES.code : undefined,
      children: text.split('\n').map(
        (line, index) =>
          new TextRun({
            text: clean(line),
            font: look.codeFont,
            size: isPaper ? undefined : 19,
            break: index > 0 ? 1 : undefined,
          }),
      ),
      spacing: isPaper ? undefined : { after: 120 },
      indent: place.indent ? { left: place.indent } : undefined,
      shading: isPaper ? undefined : { type: ShadingType.CLEAR, color: 'auto', fill: WASH },
    })
  }

  function list(node: JSONContent, place: Place): (Paragraph | Table)[] {
    const level = Math.min(place.listLevel, MAX_LIST_LEVEL)
    const left = look.listStep * (level + 1)
    const inside: Place = { ...place, listLevel: place.listLevel + 1, indent: left }
    const reference = `list-${lists.length}`
    if (node.type === 'orderedList') {
      lists.push(numberedList(reference, Number(node.attrs?.start) || 1))
    }

    return (node.content ?? []).flatMap((item) => {
      const [first = {}, ...rest] = item.content ?? []
      let marker: IParagraphOptions
      if (node.type === 'taskList') {
        const box = new TextRun(item.attrs?.checked ? '☑ ' : '☐ ')
        marker = { children: [box, ...inlines(first, place)] }
      } else if (node.type === 'orderedList') {
        marker = { numbering: { reference, level } }
      } else {
        marker = { bullet: { level } }
      }
      return [
        paragraph(first, place, { ...marker, indent: { left, hanging: MARKER } }),
        ...rest.flatMap((child) => blocks(child, inside)),
      ]
    })
  }

  function table(rows: JSONContent[]): Table {
    const columns = Math.max(
      1,
      ...rows.map((row) => (row.content ?? []).reduce((sum, cell) => sum + colspan(cell), 0)),
    )
    const width = Math.floor(look.width / columns)
    return new Table({
      columnWidths: Array.from({ length: columns }, () => width),
      width: { size: width * columns, type: WidthType.DXA },
      borders: look.hasGrid ? undefined : { ...NO_LINES, top: BLACK_LINE, bottom: BLACK_LINE },
      rows: rows.map((row) => {
        const cells = row.content ?? []
        return new TableRow({
          // Repeated at the top of each page the table runs onto.
          tableHeader: cells.length > 0 && cells.every((cell) => cell.type === 'tableHeader'),
          children: cells.map((cell) => {
            const isHeader = cell.type === 'tableHeader'
            return new TableCell({
              columnSpan: colspan(cell),
              rowSpan: Number(cell.attrs?.rowspan) || 1,
              width: { size: width * colspan(cell), type: WidthType.DXA },
              margins: isPaper
                ? { top: 40, bottom: 40, left: 80, right: 80 }
                : { top: 80, bottom: 0, left: 120, right: 120 },
              borders: isHeader && !look.hasGrid ? { bottom: BLACK_LINE } : undefined,
              shading:
                isHeader && !isPaper
                  ? { type: ShadingType.CLEAR, color: 'auto', fill: WASH }
                  : undefined,
              children: (cell.content ?? [{ type: 'paragraph' }]).flatMap((child) =>
                blocks(child, {
                  ...TOP,
                  bold: isHeader,
                  style: isPaper ? PAPER_STYLES.table : undefined,
                }),
              ),
            })
          }),
        })
      }),
    })
  }

  /** Requirements as a table: number, text, priority, status. */
  function requirements(items: JSONContent[], place: Place): (Paragraph | Table)[] {
    const textOf = (node: JSONContent): string =>
      node.text ?? (node.content ?? []).map(textOf).join('')
    const line = (text: string): JSONContent => ({
      type: 'paragraph',
      content: [{ type: 'text', text }],
    })
    const row = (cells: JSONContent[], isHeader: boolean) =>
      new TableRow({
        tableHeader: isHeader,
        children: cells.map(
          (cell, index) =>
            new TableCell({
              width: { size: REQUIREMENT_COLUMNS[index], type: WidthType.DXA },
              margins: { top: 80, bottom: 0, left: 120, right: 120 },
              shading: isHeader
                ? { type: ShadingType.CLEAR, color: 'auto', fill: WASH }
                : undefined,
              children: [paragraph(cell, { ...TOP, bold: isHeader })],
            }),
        ),
      })

    const progress = progressText(
      items.map((item) => ({ status: item.attrs?.status, text: textOf(item) })),
    )
    return [
      paragraph(line(progress), place),
      new Table({
        columnWidths: REQUIREMENT_COLUMNS,
        width: { size: DOCUMENT_LOOK.width, type: WidthType.DXA },
        rows: [
          row(['No.', 'Requirement', 'Priority', 'Status'].map(line), true),
          ...items.map((item) => {
            const { id, priority, status } = readRequirement(item.attrs)
            const text = item.content?.[0] ?? { type: 'paragraph' }
            return row([line(id), text, line(PRIORITIES[priority]), line(STATUSES[status])], false)
          }),
        ],
      }),
    ]
  }

  function inlines(node: JSONContent, place: Place): ParagraphChild[] {
    return (node.content ?? []).flatMap((child): ParagraphChild[] => {
      if (child.type === 'hardBreak') return [new TextRun({ break: 1 })]
      if (child.type === MATH_NODE) return [formula(child)]
      if (child.type !== 'text') return inlines(child, place)

      const mark = (type: string) => child.marks?.find((candidate) => candidate.type === type)
      // Not `false`: that would turn off what the paragraph's style has, such as a bold heading.
      const has = (type: string) => (mark(type) ? true : undefined)
      const link = openableUrl(String(mark('link')?.attrs?.href ?? ''))
      const isLink = mark('link') !== undefined && link !== null
      const run = new TextRun({
        text: clean(child.text ?? ''),
        bold: place.bold || has('bold'),
        italics: has('italic'),
        strike: has('strike'),
        underline: mark('underline') ? {} : undefined,
        font: mark('code') ? look.codeFont : undefined,
        style: isLink && !isPaper ? 'Hyperlink' : undefined,
      })
      return isLink ? [new ExternalHyperlink({ link, children: [run] })] : [run]
    })
  }

  /** An equation Word can edit; as LaTeX if it has something Word does not know. */
  function formula(node: JSONContent): ParagraphChild {
    const latex = clean(String(node.attrs?.latex ?? ''))
    try {
      return new WordMath({ children: latexToMath(latex) })
    } catch {
      return new TextRun({ text: latex, font: look.codeFont })
    }
  }

  return { blocks, gap, lists }
}

export async function documentToWord(name: string, root: JSONContent): Promise<Blob> {
  const { blocks, lists } = wordWriter(DOCUMENT_LOOK)
  // First: it fills `lists`.
  const children = blocks(root, TOP)

  return Packer.toBlob(
    new Document({
      title: name,
      creator: 'CollabDocs',
      styles: {
        default: {
          document: { run: { font: 'Calibri', size: 22 } },
          title: {
            run: { size: 48, bold: true, color: INK },
            paragraph: { spacing: { after: 240 } },
          },
          heading1: headingStyle(34),
          heading2: headingStyle(28),
          heading3: headingStyle(24),
        },
      },
      numbering: { config: lists },
      sections: [
        {
          children: [
            new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun(clean(name))] }),
            ...children,
          ],
        },
      ],
    }),
  )
}

function headingStyle(size: number) {
  return {
    run: { size, bold: true, color: INK },
    paragraph: { spacing: { before: 320, after: 120 }, keepNext: true },
  }
}

function colspan(cell: JSONContent): number {
  return Number(cell.attrs?.colspan) || 1
}

/** Without control characters (pasted from PDFs, say): Word refuses to open a file with them. */
export function clean(text: string): string {
  // eslint-disable-next-line no-control-regex
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
}

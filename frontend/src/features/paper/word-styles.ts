import { AlignmentType, type IBaseParagraphStyleOptions, type IStylesOptions } from 'docx'
import { PAPER_STYLES } from '@/features/editor/export-word'
import type { PaperFormat } from './types'

/*
 * The pages and styles of each format in Word, with the measurements of paper.css. They are real
 * Word styles: changing "Paper Text" in Word changes the whole paper. Lengths are in points.
 */

/** How one kind of paragraph looks, where it differs from the format's text. */
interface TextStyle {
  size?: number
  font?: string
  bold?: true
  italics?: true
  smallCaps?: true
  align?: 'left' | 'center'
  before?: number
  after?: number
  left?: number
  right?: number
  firstLine?: number
  hanging?: number
  /** On the same page as what follows. */
  keepNext?: true
}

type StyleName =
  | 'title'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'caption'
  | keyof typeof PAPER_STYLES

interface PageLook {
  page: { width: number; height: number }
  /** Top, right, bottom, left. */
  margins: [number, number, number, number]
  columns: { count: number; gap: number }
  /** Of the text. */
  size: number
  isDoubleSpaced: boolean
  isJustified: boolean
  /** Tables have lines around every cell. */
  hasGrid: boolean
  styles: Record<StyleName, TextStyle>
}

export const LETTER = { width: 612, height: 792 }
export const A4 = { width: 595.3, height: 841.9 }
const ONE_COLUMN = { count: 1, gap: 0 }

const SERIF = 'Times New Roman'
export const CODE_FONT = 'Courier New'

const HEADING: TextStyle = { bold: true, align: 'left', keepNext: true }
const CAPTION: TextStyle = { align: 'center', before: 10, after: 4, keepNext: true }
/** What the two student formats have in common. */
const STUDENT: Omit<PageLook, 'styles'> = {
  page: LETTER,
  margins: [72, 72, 72, 72],
  columns: ONE_COLUMN,
  size: 12,
  isDoubleSpaced: true,
  isJustified: false,
  hasGrid: false,
}
const STUDENT_STYLES: PageLook['styles'] = {
  title: { align: 'center' },
  heading1: HEADING,
  heading2: HEADING,
  heading3: HEADING,
  caption: { align: 'left', before: 12, keepNext: true },
  text: { firstLine: 36 },
  author: {},
  affiliation: {},
  email: {},
  abstract: {},
  table: { size: 11 },
  code: { size: 11, font: CODE_FONT },
  reference: { left: 36, hanging: 36 },
}

export const PAGE_LOOKS: Record<PaperFormat, PageLook> = {
  IEEE: {
    page: LETTER,
    margins: [54, 49, 72, 49],
    columns: { count: 2, gap: 12 },
    size: 10,
    isDoubleSpaced: false,
    isJustified: true,
    hasGrid: true,
    styles: {
      title: { size: 24, align: 'center', after: 12 },
      heading1: { smallCaps: true, align: 'center', before: 10, after: 4, keepNext: true },
      heading2: { italics: true, align: 'left', before: 10, after: 4, keepNext: true },
      heading3: { italics: true, align: 'left', before: 10, after: 4, left: 10, keepNext: true },
      caption: { ...CAPTION, size: 8, smallCaps: true },
      text: { firstLine: 10 },
      author: { size: 11, align: 'center' },
      affiliation: { italics: true, align: 'center' },
      email: { align: 'center' },
      abstract: { size: 9, bold: true, firstLine: 9 },
      table: { size: 8, align: 'left' },
      code: { size: 9, font: CODE_FONT, align: 'left' },
      reference: { size: 8, left: 18, hanging: 18 },
    },
  },
  ACM: {
    page: LETTER,
    margins: [84, 54, 85, 54],
    columns: { count: 2, gap: 24 },
    size: 9,
    isDoubleSpaced: false,
    isJustified: true,
    hasGrid: false,
    styles: {
      title: { size: 17.5, font: 'Arial', bold: true, align: 'center', after: 10 },
      heading1: { ...HEADING, size: 11, before: 8, after: 3 },
      heading2: { ...HEADING, size: 11, before: 8, after: 3 },
      heading3: { italics: true, align: 'left', before: 9, after: 4, keepNext: true },
      caption: { ...CAPTION, bold: true },
      text: { firstLine: 10 },
      author: { size: 12, align: 'center' },
      affiliation: { size: 10, align: 'center' },
      email: { size: 10, align: 'center' },
      abstract: { firstLine: 10 },
      table: { size: 8, align: 'left' },
      code: { size: 8, font: CODE_FONT, align: 'left' },
      reference: { size: 7, left: 17, hanging: 17 },
    },
  },
  LNCS: {
    page: A4,
    // Leaves the 12.2 by 19.3 cm of text Springer asks for.
    margins: [147.4, 124.7, 147.4, 124.7],
    columns: ONE_COLUMN,
    size: 10,
    isDoubleSpaced: false,
    isJustified: true,
    hasGrid: false,
    styles: {
      title: { size: 14, bold: true, align: 'center', after: 16 },
      heading1: { ...HEADING, size: 12, before: 18, after: 12 },
      heading2: { ...HEADING, before: 18, after: 8 },
      heading3: { ...HEADING, before: 10, after: 4 },
      caption: { ...CAPTION, size: 9 },
      text: { firstLine: 15 },
      author: { align: 'center', after: 10 },
      affiliation: { size: 9, align: 'center' },
      email: { size: 9, font: CODE_FONT, align: 'center' },
      abstract: { size: 9, left: 28, right: 28 },
      table: { size: 9, align: 'left' },
      code: { size: 9, font: CODE_FONT, align: 'left' },
      reference: { size: 9, left: 20, hanging: 20 },
    },
  },
  APA: {
    ...STUDENT,
    styles: {
      ...STUDENT_STYLES,
      title: { bold: true, align: 'center' },
      heading1: { ...HEADING, align: 'center' },
      heading3: { ...HEADING, italics: true },
      author: { align: 'center' },
    },
  },
  MLA: {
    ...STUDENT,
    styles: {
      ...STUDENT_STYLES,
      heading2: { italics: true, align: 'left', keepNext: true },
      heading3: { ...HEADING, align: 'center' },
    },
  },
}

/** Word counts in twentieths of a point. */
export const twips = (points: number) => Math.round(points * 20)

const length = (points: number | undefined) => (points === undefined ? undefined : twips(points))

function wordStyle(style: TextStyle, name?: string): IBaseParagraphStyleOptions {
  const { left, right, firstLine, hanging } = style
  return {
    ...(name && { name, basedOn: 'Normal', quickFormat: true }),
    run: {
      // In half points.
      size: style.size && style.size * 2,
      font: style.font ?? SERIF,
      bold: style.bold,
      italics: style.italics,
      smallCaps: style.smallCaps,
      color: '000000',
    },
    paragraph: {
      alignment: style.align && { left: AlignmentType.LEFT, center: AlignmentType.CENTER }[style.align],
      spacing: { before: length(style.before), after: length(style.after) },
      indent: {
        left: length(left),
        right: length(right),
        firstLine: length(firstLine),
        hanging: length(hanging),
      },
      keepNext: style.keepNext,
    },
  }
}

export function wordStyles(format: PaperFormat): IStylesOptions {
  const { size, isDoubleSpaced, isJustified, styles } = PAGE_LOOKS[format]
  const own = Object.keys(PAPER_STYLES) as (keyof typeof PAPER_STYLES)[]
  return {
    default: {
      document: {
        run: { font: SERIF, size: size * 2 },
        paragraph: {
          alignment: isJustified ? AlignmentType.BOTH : AlignmentType.LEFT,
          // 240 is one line.
          spacing: { line: isDoubleSpaced ? 480 : 240 },
        },
      },
      title: wordStyle(styles.title),
      heading1: wordStyle(styles.heading1),
      heading2: wordStyle(styles.heading2),
      heading3: wordStyle(styles.heading3),
      caption: wordStyle(styles.caption),
    },
    paragraphStyles: own.map((key) => ({
      id: PAPER_STYLES[key],
      ...wordStyle(styles[key], PAPER_STYLES[key].replace('Paper', 'Paper ')),
    })),
  }
}

import type { ResumeDetails, ResumeStyle } from './types'

type Font = NonNullable<ResumeStyle['font']>

interface Design {
  label: string
  usedFor: string
  font: Font
  /** Of the text, in points. */
  size: number
  /** Top and bottom, left and right; in points. */
  margins: [number, number]
  accent: string
}

/**
 * Every design, in the order the menu lists them, with what people can change about it. The rest of
 * its look is in resume.css, and for Word in word.ts. Classic follows "Jake's Resume" and Modern
 * "Awesome CV", both from Overleaf. All have one column, which the programs that read job
 * applications need.
 */
export const DESIGNS: Record<ResumeDetails['design'], Design> = {
  CLASSIC: {
    label: 'Classic',
    usedFor: 'Black and white, fits every company',
    font: 'TIMES',
    size: 11,
    margins: [36, 43.2],
    accent: '#000000',
  },
  MODERN: {
    label: 'Modern',
    usedFor: 'A little colour and more space',
    font: 'SOURCE_SANS',
    size: 10,
    margins: [42.5, 56.7],
    accent: '#dc3522',
  },
  COMPACT: {
    label: 'Compact',
    usedFor: 'Small and tight, for a lot of experience',
    font: 'ARIAL',
    size: 9,
    margins: [36, 36],
    accent: '#000000',
  },
}

interface FontFiles {
  label: string
  /** As in CSS, with what stands in for it. */
  css: string
  /** Word cannot load fonts: one that computers with Word have, the same or close to it. */
  word: string
  /** At Google Fonts, for those that computers do not have. */
  web?: { name: string; family: string }
}

export const FONTS: Record<Font, FontFiles> = {
  TIMES: {
    label: 'Times New Roman',
    css: '"Times New Roman", Tinos, "Liberation Serif", serif',
    word: 'Times New Roman',
  },
  GEORGIA: { label: 'Georgia', css: 'Georgia, Gelasio, serif', word: 'Georgia' },
  GARAMOND: {
    label: 'Garamond',
    css: '"EB Garamond", Garamond, serif',
    word: 'Garamond',
    web: { name: 'EB Garamond', family: 'EB+Garamond:ital,wght@0,400..700;1,400..700' },
  },
  ARIAL: { label: 'Arial', css: 'Arial, Arimo, "Liberation Sans", sans-serif', word: 'Arial' },
  SOURCE_SANS: {
    label: 'Source Sans',
    css: '"Source Sans 3", Calibri, Arial, sans-serif',
    word: 'Calibri',
    web: { name: 'Source Sans 3', family: 'Source+Sans+3:ital,wght@0,300..700;1,300..700' },
  },
  LATO: {
    label: 'Lato',
    css: 'Lato, Carlito, Calibri, sans-serif',
    word: 'Calibri',
    web: { name: 'Lato', family: 'Lato:ital,wght@0,300;0,400;0,700;1,400;1,700' },
  },
}

/** Dark enough to read on white, also when printed. */
export const ACCENTS: [color: string, name: string][] = [
  ['#000000', 'Black'],
  ['#1e3a5f', 'Navy'],
  ['#1d4ed8', 'Blue'],
  ['#0f766e', 'Teal'],
  ['#166534', 'Green'],
  ['#6d28d9', 'Purple'],
  ['#9f1239', 'Burgundy'],
  ['#dc3522', 'Red'],
]

export const TEXT_SIZES = [8.5, 9, 9.5, 10, 10.5, 11, 11.5, 12]

export const SPACINGS: Record<NonNullable<ResumeStyle['spacing']>, string> = {
  TIGHT: 'Tighter',
  ROOMY: 'Roomier',
}

export const MARGINS: Record<NonNullable<ResumeStyle['margins']>, string> = {
  NARROW: 'Narrow',
  MEDIUM: 'Medium',
  WIDE: 'Wide',
}

/** On all sides, in points. */
const MARGIN_WIDTHS = { NARROW: 36, MEDIUM: 54, WIDE: 72 }

/** How many times the design's own height of a line, and its own space between things. */
const SPACING_FACTORS = { TIGHT: [0.92, 0.6], ROOMY: [1.12, 1.5] } as const

/** The design with what was changed about it; for its pages and for Word. */
export function lookOf({ design, style }: Pick<ResumeDetails, 'design' | 'style'>) {
  const own = DESIGNS[design]
  const [lineHeight, gap] = style.spacing ? SPACING_FACTORS[style.spacing] : [1, 1]
  const width = style.margins && MARGIN_WIDTHS[style.margins]
  return {
    font: FONTS[style.font ?? own.font],
    size: style.size ?? own.size,
    accent: style.accent ?? own.accent,
    margins: width ? [width, width] : own.margins,
    lineHeight,
    gap,
  }
}

/** Whether it has the length recruiters like, and what helps if not. */
export function describeLength(pages: number, design: ResumeDetails['design']): string {
  if (pages === 1) return 'Fits on 1 page'
  const smaller = design === 'COMPACT' ? '' : ' or try the Compact design'
  return `${pages} pages: most resumes should fit on one, so shorten some bullets${smaller}`
}

export const PAPER_SIZES: Record<ResumeDetails['paperSize'], string> = {
  A4: 'A4',
  LETTER: 'US Letter',
}

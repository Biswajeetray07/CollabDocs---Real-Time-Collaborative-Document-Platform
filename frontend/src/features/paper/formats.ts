import type { PaperFormat } from './types'

interface PaperFormatRules {
  label: string
  /** Who asks for it. */
  usedFor: string
  /** I. A. 1), or 1 1.1 1.1.1, or no numbers. */
  headings: 'roman' | 'decimal' | 'none'
  /** How many levels of headings have a number. */
  numberedLevels: number
  /** Third-level headings start their paragraph, followed by this; null: a line of their own. */
  runInEnd: string | null
  /** What stands before a table's caption. */
  tableLabel: (number: number) => string
  /** The label has a line of its own, above the caption. */
  tableLabelOnOwnLine: boolean
  tableLabelBold: boolean
  /** What the format calls its keywords. */
  keywords: string
  /** Most words in the abstract; null if the format has no abstract. */
  abstractLimit: number | null
  /** A student paper: it prints the teacher, course and due date. */
  hasCourse: boolean
}

/**
 * Every format, in the order the menu lists them. How each looks is in paper.css, and how its
 * first page is put together in build-paper.ts (for Word: word-styles.ts and word.ts). The values come from the official templates
 * (IEEEtran, acmart sigconf, llncs) and Purdue's APA 7 and MLA 9 guides.
 */
export const paperFormats: Record<PaperFormat, PaperFormatRules> = {
  IEEE: {
    label: 'IEEE',
    usedFor: 'Engineering, computer science, electronics',
    headings: 'roman',
    numberedLevels: 3,
    runInEnd: ':',
    tableLabel: (number) => `TABLE ${roman(number)}`,
    tableLabelOnOwnLine: true,
    tableLabelBold: false,
    keywords: 'Index terms',
    abstractLimit: 250,
    hasCourse: false,
  },
  ACM: {
    label: 'ACM',
    usedFor: 'Computer science conferences',
    headings: 'decimal',
    numberedLevels: 3,
    runInEnd: '.',
    tableLabel: (number) => `Table ${number}:`,
    tableLabelOnOwnLine: false,
    tableLabelBold: true,
    keywords: 'Keywords',
    abstractLimit: 250,
    hasCourse: false,
  },
  LNCS: {
    label: 'Springer LNCS',
    usedFor: 'Computer science proceedings',
    headings: 'decimal',
    numberedLevels: 2,
    runInEnd: '.',
    tableLabel: (number) => `Table ${number}.`,
    tableLabelOnOwnLine: false,
    tableLabelBold: true,
    keywords: 'Keywords',
    abstractLimit: 250,
    hasCourse: false,
  },
  APA: {
    label: 'APA 7',
    usedFor: 'Psychology, education, social sciences',
    headings: 'none',
    numberedLevels: 0,
    runInEnd: null,
    tableLabel: (number) => `Table ${number}`,
    tableLabelOnOwnLine: true,
    tableLabelBold: true,
    keywords: 'Keywords',
    abstractLimit: 250,
    hasCourse: true,
  },
  MLA: {
    label: 'MLA 9',
    usedFor: 'Literature, humanities',
    headings: 'none',
    numberedLevels: 0,
    runInEnd: null,
    tableLabel: (number) => `Table ${number}`,
    tableLabelOnOwnLine: true,
    tableLabelBold: false,
    keywords: 'Keywords',
    abstractLimit: null,
    hasCourse: true,
  },
}

const ROMAN: [number, string][] = [
  [100, 'C'],
  [90, 'XC'],
  [50, 'L'],
  [40, 'XL'],
  [10, 'X'],
  [9, 'IX'],
  [5, 'V'],
  [4, 'IV'],
  [1, 'I'],
]

export function roman(number: number): string {
  let left = number
  let text = ''
  for (const [value, letters] of ROMAN) {
    while (left >= value) {
      text += letters
      left -= value
    }
  }
  return text
}

/** A, B … Z, AA, AB … */
export function letter(number: number): string {
  const before = Math.floor((number - 1) / 26)
  return (before > 0 ? letter(before) : '') + String.fromCharCode(65 + ((number - 1) % 26))
}

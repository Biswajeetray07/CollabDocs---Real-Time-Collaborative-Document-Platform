import type { Schema } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'
import { loadWebFonts } from '@/lib/web-fonts'
import { buildPaper, type PaperSection } from './build-paper'
import { hasMath, loadMath } from './math'
import { surname } from './paper-parts'
import type { PaperDetails, PaperFormat } from './types'

/*
 * A paper on real pages, for Page view and its PDF; resumes are laid out here too. The browser
 * fills a page's columns; what no longer fits runs on into more columns beside the page, and from
 * there it is moved to the next.
 */

/** Far more than any paper has; stops a paper that somehow never ends. */
const MAX_PAGES = 500

export type PageSize = 'A4' | 'LETTER'

export async function paperPages(
  schema: Schema,
  name: string,
  details: PaperDetails,
  doc: JSONContent,
): Promise<HTMLElement[]> {
  // Before measuring: with another font the lines break elsewhere.
  await Promise.all([loadFonts(details.format), hasMath(doc) && loadMathFonts()])

  const { format, authors } = details
  return layOutPages(buildPaper(schema, name, details, doc), (number) => {
    const page = emptyPage('paper-format', format === 'LNCS' ? 'A4' : 'LETTER')
    page.dataset.format = format
    const printed = pageNumber(format, number, authors[0]?.name)
    if (printed) page.append(printed)
    return page
  })
}

/** `look` is the class that says how the text on it looks. */
export function emptyPage(look: string, size: PageSize): HTMLElement {
  const page = document.createElement('div')
  page.className = `paper-page ${look}`
  page.dataset.size = size
  return page
}

/** Puts the sections on as many pages as they need. Their fonts must be loaded already. */
export function layOutPages(
  sections: PaperSection[],
  newPage: (number: number) => HTMLElement,
): HTMLElement[] {
  const desk = document.createElement('div')
  desk.className = 'paper-measure'
  document.body.append(desk)

  const pages: HTMLElement[] = []
  let columns: HTMLElement | null = null
  for (const { front, flow } of sections) {
    let above = front
    let rest: DocumentFragment | null = document.createDocumentFragment()
    rest.append(...flow)
    while (rest && pages.length < MAX_PAGES) {
      const page = newPage(pages.length + 1)
      if (above) page.append(above)
      above = undefined

      columns = document.createElement('div')
      columns.className = 'doc-prose paper-columns'
      columns.append(rest)
      page.append(columns)
      desk.append(page)
      fitEquations(columns)
      // Fixed, so the page breaks at the same place wherever it is shown.
      columns.style.height = `${columns.getBoundingClientRect().height}px`

      rest = takeOverflow(columns)
      pages.push(page)
    }
  }
  // The columns of the last page end at the same height.
  if (columns) columns.style.columnFill = 'balance'
  desk.remove()
  return pages
}

/** Equations wider than their column are printed smaller. */
function fitEquations(columns: HTMLElement): void {
  for (const math of columns.querySelectorAll<HTMLElement>('[data-equation] > .katex-display')) {
    const scale = math.clientWidth / math.scrollWidth
    if (scale < 1) math.style.fontSize = `${scale}em`
  }
}

/** Only student formats print page numbers; publishers add their own to the others. */
function pageNumber(format: PaperFormat, number: number, author = ''): HTMLElement | null {
  if (format !== 'APA' && format !== 'MLA') return null
  const made = document.createElement('p')
  made.className = 'paper-page-number'
  made.textContent = format === 'MLA' ? `${surname(author)} ${number}`.trim() : String(number)
  return made
}

/** Takes out what lies beyond the page's own columns; null if all of it fits. */
function takeOverflow(columns: HTMLElement): DocumentFragment | null {
  const edge = columns.getBoundingClientRect().right
  const range = document.createRange()
  const rectsOf = (target: Element | Range) =>
    [...target.getClientRects()].filter(({ width, height }) => width > 0 || height > 0)
  const isBeyond = ({ left }: DOMRect) => left > edge

  /** The first character of a text that lies beyond the page (some of it does). */
  const firstBeyond = (text: Text) => {
    let fits = 0
    let beyond = text.length
    while (beyond - fits > 1) {
      const middle = Math.floor((fits + beyond) / 2)
      range.setStart(text, 0)
      range.setEnd(text, middle)
      if (rectsOf(range).some(isBeyond)) beyond = middle
      else fits = middle
    }
    return beyond - 1
  }

  // The first thing that starts beyond the page, or the first text that runs on beyond it.
  const walker = document.createTreeWalker(
    columns,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
    // An equation is never divided.
    (inner) =>
      inner.parentElement?.closest('[data-equation]')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  )
  let node = walker.nextNode()
  let offset = 0
  for (; node; node = walker.nextNode()) {
    if (node instanceof Text) {
      range.selectNodeContents(node)
      if (rectsOf(range).some(isBeyond)) {
        offset = firstBeyond(node)
        break
      }
    } else if (rectsOf(node as Element).slice(0, 1).some(isBeyond)) {
      break
    }
  }
  if (!node) return null

  let start: Node = node
  if (offset > 0) {
    range.setStart(start, offset)
  } else {
    // Take the whole paragraph, row or list with its first word: leave no empty one behind.
    while (!start.previousSibling && start.parentNode && start.parentNode !== columns) {
      start = start.parentNode
    }
    // Not even the first thing fits on an empty page: it stays, cut off.
    if (!start.previousSibling) return null
    range.setStartBefore(start)
  }
  range.setEnd(columns, columns.childNodes.length)

  let depth = 0
  for (let parent = start.parentNode; parent && parent !== columns; parent = parent.parentNode) {
    depth += 1
  }
  const rest = range.extractContents()

  // A word the browser had hyphenated here keeps its hyphen.
  if (offset > 0 && node instanceof Text) {
    if (/\p{L}$/u.test(node.data) && /^\p{L}/u.test(rest.textContent ?? '')) node.data += '-'
  }

  // Everything that was cut in two: its second half is no new paragraph, list or item.
  let kept: Element | null = columns
  let moved: Element | DocumentFragment | null = rest
  for (; depth > 0; depth -= 1) {
    kept = kept?.lastElementChild ?? null
    moved = moved?.firstElementChild ?? null
    if (!kept || !moved) break
    kept.classList.add('paper-cut')
    moved.classList.add('paper-continued')
    if (kept instanceof HTMLOListElement && moved instanceof HTMLOListElement) {
      // An item cut in two is counted on both pages.
      moved.start = kept.start + kept.children.length - (depth > 1 ? 1 : 0)
    }
  }
  return rest
}

const MATH_FACES = [
  '12px KaTeX_Main',
  'bold 12px KaTeX_Main',
  'italic 12px KaTeX_Math',
  '12px KaTeX_AMS',
  ...[1, 2, 3, 4].map((size) => `12px KaTeX_Size${size}`),
]

/** Resolves when formulas can be drawn; without a connection they are printed as LaTeX. */
async function loadMathFonts(): Promise<void> {
  try {
    await loadMath()
    await Promise.allSettled(MATH_FACES.map((face) => document.fonts.load(face)))
  } catch {
    // They stay as they were written.
  }
}

/** ACM's own typeface. The other formats use Times, which computers have. */
const ACM_FONTS = [
  'Libertinus+Serif:ital,wght@0,400;0,700;1,400;1,700',
  'Libertinus+Sans:wght@400;700',
]
const ACM_FACES = [
  '12px "Libertinus Serif"',
  'bold 12px "Libertinus Serif"',
  'italic 12px "Libertinus Serif"',
  'bold 12px "Libertinus Sans"',
]

/** Resolves when the format's fonts are there; without a connection others take their place. */
export async function loadFonts(format: PaperFormat): Promise<void> {
  if (format === 'ACM') await loadWebFonts(ACM_FONTS, ACM_FACES)
}

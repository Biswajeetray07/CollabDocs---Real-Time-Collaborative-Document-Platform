import type { JSONContent } from '@tiptap/react'
import { joinNames } from './paper-parts'
import type { PaperFormat, PaperSource } from './types'

/*
 * One source as it stands in the list of references, in each format. The rules come from the
 * official bibliography styles (IEEEtran.bst and IEEE's guide for web pages, ACM-Reference-Format
 * .bst, splncs04.bst) and Purdue's APA 7 and MLA 9 guides. What a source lacks is left out.
 */

interface Styled {
  text: string
  mark: 'italic' | 'bold' | 'link'
}
type Part = string | Styled
type Parts = Part | Part[]

const textOfPart = (part: Part | undefined) => (typeof part === 'object' ? part.text : (part ?? ''))
const isEmpty = (parts: Parts) => [parts].flat().every((part) => !textOfPart(part))

const styled = (mark: Styled['mark']) => (text: string) => (text ? { text, mark } : '')
const italic = styled('italic')
const bold = styled('bold')
const link = styled('link')

/** Those that are there, with the separator between them. */
function join(separator: string, ...items: Parts[]): Part[] {
  return items
    .filter((item) => !isEmpty(item))
    .flatMap((item, index) => [...(index > 0 ? [separator] : []), ...[item].flat()])
}

/** Each closed with a full stop, unless it ends with one already (or with "?" or "!"). */
function sentences(...items: Parts[]): Part[] {
  const closed = items
    .filter((item) => !isEmpty(item))
    .map((item) => {
      const parts = [item].flat().filter((part) => textOfPart(part))
      return /[.?!]”?$/.test(textOfPart(parts.at(-1))) ? parts : [...parts, '.']
    })
  return join(' ', ...closed)
}

/** Without the full stop after the last part: Springer's style has none. */
const open = (parts: Part[]) => (parts.at(-1) === '.' ? parts.slice(0, -1) : parts)

/** “Title,” or “Title.”; a title that ends with "?" keeps just that. */
function quoted(title: string, end: ',' | '.'): string {
  const text = title.replace(/\.$/, '')
  return `“${text}${/[?!]$/.test(text) ? '' : end}”`
}

const before = (word: string, text: string, after = '') => (text ? `${word}${text}${after}` : '')

const dashed = (range: string, dash = '–') => range.replace(/\s*[-–—]+\s*/g, dash)

/** "p. 5" or "pp. 5–7". */
export function pageText(pages: string, dash = '–'): string {
  if (!pages) return ''
  return `${/[-–—,]/.test(pages) ? 'pp.' : 'p.'} ${dashed(pages, dash)}`
}

/** "2" as "2nd"; words are kept as they are. */
export function ordinal(edition: string): string {
  const number = Number(edition)
  if (!Number.isInteger(number) || number < 1) return edition.replace(/\s*ed(ition|n|)\.?$/i, '')
  const isTeen = number % 100 > 10 && number % 100 < 14
  return `${number}${(!isTeen && ['', 'st', 'nd', 'rd'][number % 10]) || 'th'}`
}

const doiUrl = (doi: string) => before('https://doi.org/', doi)
/** The DOI is preferred: it keeps working when pages move. */
const linkOf = ({ doi, url }: PaperSource) => link(doiUrl(doi) || url)

// ── Dates (saved as YYYY-MM-DD) ─────────────────────────────────────────────

export const MONTHS =
  'January February March April May June July August September October November December'.split(' ')
/** As MLA and IEEE shorten them. */
export const SHORT_MONTHS = 'Jan. Feb. Mar. Apr. May June July Aug. Sept. Oct. Nov. Dec.'.split(' ')

export function writeDate(
  date: string,
  write: (day: number, month: number, year: string) => string,
): string {
  const [year, month, day] = date.split('-')
  return year && month && day ? write(Number(day), Number(month) - 1, year) : ''
}

// ── Names (saved as "Surname, First names") ─────────────────────────────────

export function nameOf(author: string): { surname: string; given: string } {
  const [surname, ...given] = author.split(',')
  return { surname: surname.trim(), given: given.join(',').trim() }
}

export const surnamesOf = (source: PaperSource) =>
  source.authors.map((author) => nameOf(author).surname)

/** "Jean-Paul Marie" as "J.-P. M."; `space` goes between two first names. */
function initials(given: string, space = ' '): string {
  return given
    .split(/\s+|\.(?!-)\s*/)
    .map((name) =>
      name
        .split('-')
        .filter(Boolean)
        .map((part) => `${[...part][0].toUpperCase()}.`)
        .join('-'),
    )
    .filter(Boolean)
    .join(space)
}

const fullName = (author: string) => {
  const { surname, given } = nameOf(author)
  return given ? `${given} ${surname}` : surname
}

/** Y. LeCun, Y. Bengio, and G. Hinton; of more than six only the first. */
function ieeeNames(authors: string[]): string {
  const names = authors.map((author) => {
    const { surname, given } = nameOf(author)
    return given ? `${initials(given)} ${surname}` : surname
  })
  return names.length > 6 ? `${names[0]} et al.` : joinNames(names, true)
}

/** LeCun, Y., Bengio, Y., Hinton, G. */
function lncsNames(authors: string[]): string {
  return authors
    .map((author) => {
      const { surname, given } = nameOf(author)
      return given ? `${surname}, ${initials(given, '')}` : surname
    })
    .join(', ')
}

/** LeCun, Y., Bengio, Y., & Hinton, G.; of more than twenty, the first nineteen and the last. */
function apaNames(authors: string[]): string {
  const names = authors.map((author) => {
    const { surname, given } = nameOf(author)
    return given ? `${surname}, ${initials(given)}` : surname
  })
  if (names.length < 2) return names.join('')
  if (names.length > 20) return `${names.slice(0, 19).join(', ')}, . . . ${names.at(-1)}`
  return `${names.slice(0, -1).join(', ')}, & ${names.at(-1)}`
}

/** LeCun, Yann, and Yoshua Bengio; of more than two only the first. */
function mlaNames(authors: string[]): string {
  if (authors.length === 0) return ''
  const { surname, given } = nameOf(authors[0])
  const first = given ? `${surname}, ${given}` : surname
  if (authors.length === 1) return first
  return authors.length === 2 ? `${first}, and ${fullName(authors[1])}` : `${first}, et al.`
}

// ── The formats ─────────────────────────────────────────────────────────────

function ieee(source: PaperSource): Part[] {
  const { type, title, container, volume, issue, publisher, edition } = source
  const by = ieeeNames(source.authors)
  const year = source.year || 'n.d.'
  const pages = pageText(source.pages)
  const doi = before('doi: ', source.doi)
  const online = source.doi ? '' : source.url
  const titled = [before('', by, ', '), quoted(title, ',')]
  const available = online ? [' [Online]. Available: ', link(online)] : []

  switch (type) {
    case 'ARTICLE': {
      const where = join(
        ', ',
        italic(container),
        before('vol. ', volume),
        before('no. ', issue),
        pages,
        year,
        doi,
      )
      return [...sentences([...titled, ' ', ...where]), ...available]
    }
    case 'CONFERENCE': {
      const place = join(', ', publisher, year, pages, doi)
      const inBook = join(', ', container && ['in ', italic(container)], before('vol. ', volume))
      if (isEmpty(inBook)) return [...sentences([...titled, ' ', ...place]), ...available]
      return [...sentences([...titled, ' ', ...inBook], place), ...available]
    }
    case 'BOOK': {
      const book = join(', ', by, italic(title), before('', ordinal(edition), ' ed.'))
      return [...sentences(book, join(', ', publisher, year, doi)), ...available]
    }
    case 'WEBSITE': {
      const accessed = writeDate(source.accessed, (d, m, y) => `${SHORT_MONTHS[m]} ${d}, ${y}`)
      return [
        ...sentences(by, quoted(title, '.'), container, before('Accessed: ', accessed)),
        ...available,
      ]
    }
  }
}

function acm(source: PaperSource): Part[] {
  const { type, title, container, volume, issue, publisher, edition } = source
  const by = joinNames(source.authors.map(fullName), true)
  const year = source.year || '[n. d.]'
  const pages = dashed(source.pages)

  switch (type) {
    case 'ARTICLE': {
      const number = join(', ', join(' ', italic(container), volume), issue)
      const where = join(', ', join(' ', number, before('(', source.year, ')')), pages)
      return join(' ', sentences(by, year, title, where), linkOf(source))
    }
    case 'CONFERENCE': {
      const inBook = container ? ['In ', italic(container)] : ''
      const place = join(', ', before('Vol. ', volume), publisher, pages)
      return join(' ', sentences(by, year, title, inBook, place), linkOf(source))
    }
    case 'BOOK': {
      const book = join(' ', italic(title), before('(', ordinal(edition), ' ed.)'))
      return join(' ', sentences(by, year, book, publisher), linkOf(source))
    }
    case 'WEBSITE': {
      const read = writeDate(source.accessed, (d, m, y) => `${MONTHS[m]} ${d}, ${y}`)
      const from = before('Retrieved ', read, ' from')
      return join(' ', sentences(by, year, title, container), from, linkOf(source))
    }
  }
}

function lncs(source: PaperSource): Part[] {
  const { type, title, container, volume, issue, publisher, edition } = source
  const by = lncsNames(source.authors)
  const head = by ? `${by}: ${title}` : title
  const year = before('(', source.year, ')')

  switch (type) {
    case 'ARTICLE': {
      const number = [bold(volume), before('(', issue, ')')]
      const where = join(' ', container, join(', ', number, dashed(source.pages)), year)
      return open(sentences(head, where, linkOf(source)))
    }
    case 'CONFERENCE': {
      const place = join(', ', before('vol. ', volume), pageText(source.pages))
      const published = join(' ', publisher, year)
      return open(sentences(head, before('In: ', container), place, published, linkOf(source)))
    }
    case 'BOOK': {
      const place = join(', ', publisher, before('', ordinal(edition), ' edn.'))
      return open(sentences(head, join(' ', place, year), linkOf(source)))
    }
    case 'WEBSITE': {
      const read = writeDate(source.accessed, () => source.accessed.replaceAll('-', '/'))
      const page = container ? [...sentences(head), ' ', container] : head
      return join(', ', join(' ', page, year), linkOf(source), before('last accessed ', read))
    }
  }
}

/** `suffix` tells works of the same authors and year apart: 2015a, 2015b. */
export function apaYear(source: PaperSource, suffix = ''): string {
  if (source.year) return source.year + suffix
  return suffix ? `n.d.-${suffix}` : 'n.d.'
}

function apa(source: PaperSource, suffix: string): Part[] {
  const { type, title, container, volume, issue, publisher, edition } = source
  const by = apaNames(source.authors)
  const year = `(${apaYear(source, suffix)})`
  /** Without an author the title takes their place. */
  const start = (work: Parts) => (by ? [by, year, work] : [work, year])

  switch (type) {
    case 'ARTICLE': {
      const number = [italic(volume), before('(', issue, ')')]
      const where = join(', ', italic(container), number, dashed(source.pages))
      return join(' ', sentences(...start(title), where), linkOf(source))
    }
    case 'CONFERENCE': {
      const pages = before('(', pageText(source.pages), ')')
      const inBook = container ? ['In ', ...join(' ', italic(container), pages)] : ''
      return join(' ', sentences(...start(title), inBook, publisher), linkOf(source))
    }
    case 'BOOK': {
      const book = join(' ', italic(title), before('(', ordinal(edition), ' ed.)'))
      return join(' ', sentences(...start(book), publisher), linkOf(source))
    }
    case 'WEBSITE': {
      // Not twice, when the site is the author.
      const site = container === by ? '' : container
      return join(' ', sentences(...start(italic(title)), site), linkOf(source))
    }
  }
}

function mla(source: PaperSource): Part[] {
  const { type, title, container, volume, issue, publisher, edition, year } = source
  const by = mlaNames(source.authors)
  const pages = pageText(source.pages, '-')

  switch (type) {
    case 'ARTICLE':
    case 'CONFERENCE': {
      const where = join(
        ', ',
        italic(container),
        before('vol. ', volume),
        type === 'ARTICLE' ? before('no. ', issue) : publisher,
        year,
        pages,
        linkOf(source),
      )
      return sentences(by, quoted(title, '.'), where)
    }
    case 'BOOK': {
      const place = join(
        ', ',
        before('', ordinal(edition), ' ed.'),
        publisher,
        year,
        linkOf(source),
      )
      return sentences(by, italic(title), place)
    }
    case 'WEBSITE': {
      const read = writeDate(source.accessed, (d, m, y) => `${d} ${SHORT_MONTHS[m]} ${y}`)
      const where = join(', ', italic(container), year, linkOf(source))
      return sentences(by, quoted(title, '.'), where, before('Accessed ', read))
    }
  }
}

const WRITERS: Record<PaperFormat, (source: PaperSource, suffix: string) => Part[]> = {
  IEEE: ieee,
  ACM: acm,
  LNCS: lncs,
  APA: apa,
  MLA: mla,
}

/** The source as text of the document: with italics, bold and its link. */
export function referenceText(
  source: PaperSource,
  format: PaperFormat,
  suffix = '',
): JSONContent[] {
  return WRITERS[format](source, suffix)
    .filter((part) => textOfPart(part))
    .map((part) => {
      if (typeof part === 'string') return { type: 'text', text: part }
      const attrs = part.mark === 'link' ? { attrs: { href: part.text } } : {}
      return { type: 'text', text: part.text, marks: [{ type: part.mark, ...attrs }] }
    })
}

import { bibText, latexRange, plainUrl } from './latex-text'
import { MONTHS, nameOf, ordinal, SHORT_MONTHS, writeDate } from './references'
import type { PaperFormat, PaperSource } from './types'

/*
 * Sources as a BibTeX file. Each format's own style turns them into its list of references; the
 * styles read web pages from different fields, so the file is made for one format.
 */

const ENTRIES = { ARTICLE: 'article', CONFERENCE: 'inproceedings', BOOK: 'book' }

/** What each style reads a web page from: the kind of entry, and the field for its website. */
const WEB_PAGES: Record<PaperFormat, { entry: string; site: string }> = {
  IEEE: { entry: 'online', site: 'howpublished' },
  ACM: { entry: 'misc', site: 'howpublished' },
  LNCS: { entry: 'misc', site: 'howpublished' },
  APA: { entry: 'online', site: 'eprint' },
  MLA: { entry: 'online', site: 'journaltitle' },
}

/** An organisation is put in braces, or its last word would be taken for a surname. */
function authorText(author: string): string {
  const { surname, given } = nameOf(author)
  if (!given) return `{${bibText(surname)}}`
  return `${bibText(surname)}, ${bibText(given.replaceAll(',', ''))}`
}

/** When a web page was read, in the field and words of the format. APA leaves it out. */
function accessedField({ accessed }: PaperSource, format: PaperFormat): Record<string, string> {
  switch (format) {
    case 'IEEE': {
      const date = writeDate(accessed, (d, m, y) => `${SHORT_MONTHS[m]} ${d}, ${y}`)
      return { note: date && `Accessed: ${date}` }
    }
    case 'ACM':
      return { lastaccessed: writeDate(accessed, (d, m, y) => `${MONTHS[m]} ${d}, ${y}`) }
    case 'LNCS':
      return { note: accessed && `last accessed ${accessed.replaceAll('-', '/')}` }
    case 'MLA':
      return { urldate: accessed }
    case 'APA':
      return {}
  }
}

function fieldsOf(source: PaperSource, format: PaperFormat): Record<string, string> {
  const { type, authors, doi } = source
  const isWebPage = type === 'WEBSITE'
  const hasNames = format === 'APA' || format === 'MLA'
  const container = bibText(source.container)
  const fields: Record<string, string> = {
    author: authors.map(authorText).join(' and '),
    // The second braces keep the capitals: the styles would write "MRI" as "mri".
    title: `{${bibText(source.title)}}`,
    // IEEE gives a web page only the date it was read.
    year: format === 'IEEE' && isWebPage ? '' : bibText(source.year),
  }
  if (type === 'ARTICLE') fields.journal = container
  if (type === 'CONFERENCE') fields.booktitle = container
  // APA does not repeat a site that is the author.
  if (isWebPage && !(format === 'APA' && authors[0] === source.container)) {
    fields[WEB_PAGES[format].site] = container
  }
  Object.assign(fields, {
    volume: bibText(source.volume),
    number: bibText(source.issue),
    pages: latexRange(source.pages),
    publisher: bibText(source.publisher),
    // APA's and MLA's styles make "2nd" of "2" themselves.
    edition: bibText(
      hasNames && /^\d+$/.test(source.edition) ? source.edition : ordinal(source.edition),
    ),
  })
  if (isWebPage) Object.assign(fields, accessedField(source, format))
  // IEEE's style has no field for it. The braces keep "doi" from becoming "Doi".
  if (doi && format === 'IEEE') {
    fields.note = `{doi}: \\href{https://doi.org/${plainUrl(doi)}}{${bibText(doi)}}`
  } else if (doi) fields.doi = plainUrl(doi)
  else fields.url = plainUrl(source.url)
  return fields
}

export function toBibtex(sources: PaperSource[], format: PaperFormat): string {
  return sources
    .map((source) => {
      const entry = source.type === 'WEBSITE' ? WEB_PAGES[format].entry : ENTRIES[source.type]
      const fields = Object.entries(fieldsOf(source, format))
        .filter(([, value]) => value)
        .map(([field, value]) => `  ${field} = {${value}},\n`)
      return `@${entry}{${source.id},\n${fields.join('')}}\n`
    })
    .join('\n')
}

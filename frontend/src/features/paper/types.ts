export type PaperFormat = 'IEEE' | 'ACM' | 'LNCS' | 'APA' | 'MLA'

export interface PaperAuthor {
  name: string
  /** University or company; empty when there is none. */
  affiliation: string
  email: string
}

/** What a research paper has beside its title and text (backend paper.repository.ts). */
export interface PaperDetails {
  format: PaperFormat
  /** In the order they are printed. */
  authors: PaperAuthor[]
  keywords: string[]
  /** Printed on student papers (APA, MLA); empty when not given. */
  instructor: string
  course: string
  dueDate: string
  /** What the text can cite, in the order they were added. */
  sources: PaperSource[]
}

export type SourceType = 'ARTICLE' | 'CONFERENCE' | 'BOOK' | 'WEBSITE'

/** Everything but the type and title may be empty. */
export interface SourceInput {
  type: SourceType
  title: string
  /** "Surname, First names", or the name of an organisation without a comma. */
  authors: string[]
  year: string
  /** What it appeared in: the journal, proceedings, book or website. */
  container: string
  volume: string
  issue: string
  pages: string
  publisher: string
  edition: string
  doi: string
  url: string
  /** When a web page was read, as YYYY-MM-DD. */
  accessed: string
}

/** `id` is the readable key the text cites it by, such as "lecun2015deep". */
export type PaperSource = SourceInput & { id: string }

/** The server keeps to the same limits (backend paper.validator.ts). */
export const MAX_AUTHORS = 20
export const MAX_AUTHOR_NAME_LENGTH = 100
export const MAX_AFFILIATION_LENGTH = 200
export const MAX_KEYWORDS = 10
export const MAX_KEYWORD_LENGTH = 50
export const MAX_COURSE_FIELD_LENGTH = 100
export const MAX_SOURCES = 200
export const MAX_SOURCE_AUTHORS = 50
export const MAX_SOURCE_AUTHOR_LENGTH = 150
export const SOURCE_LIMITS = {
  title: 500,
  year: 50,
  container: 300,
  volume: 50,
  issue: 50,
  pages: 50,
  publisher: 200,
  edition: 50,
  doi: 200,
  url: 2000,
}

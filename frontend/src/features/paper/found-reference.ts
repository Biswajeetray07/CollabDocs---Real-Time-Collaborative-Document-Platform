import { nameOf } from './references'
import type { SourceInput } from './types'

/** An entry of a typed list of references (ai-service/app/graph/paper_references.py). */
export interface FoundReference {
  /** As in "[7]"; null if the entry has none. */
  number: number | null
  /** The numbered blocks it is in, from 1. */
  blocks: number[]
  /** The entry as it was typed. */
  original: string
  /** Much of it is in none of the fields: it may be more than one reference. */
  isLong: boolean
  source: SourceInput
}

/** What is asked at Crossref or DataCite to find the record of an entry. */
export interface SoughtSource {
  title: string
  /** The surname of its first author. */
  author: string
  /** Four digits, or empty. */
  year: string
  doi: string
}

const ARXIV = /arxiv(?:\.org\/(?:abs|pdf)\/|[:\s]+)(\d{4}\.\d{4,5})/i

export function soughtOf({ source, original }: FoundReference): SoughtSource {
  // Every paper at arXiv has a DOI made of its number.
  const arxiv = ARXIV.exec(original)?.[1]
  return {
    title: source.title,
    author: nameOf(source.authors[0] ?? '').surname,
    year: /\d{4}/.exec(source.year)?.[0] ?? '',
    doi: source.doi || (arxiv ? `10.48550/arXiv.${arxiv}` : ''),
  }
}

const FILLED = [
  'year',
  'container',
  'volume',
  'issue',
  'pages',
  'publisher',
  'edition',
  'doi',
  'url',
  'accessed',
] as const

/** The record that was found, with what only the typed entry says. */
export function combine(typed: SourceInput, found: SourceInput): SourceInput {
  // The preprint of a published paper only adds to what was typed about that paper.
  const isPreprint = found.type === 'WEBSITE' && typed.type !== 'WEBSITE'
  const [main, other] = isPreprint ? [typed, found] : [found, typed]
  const result = {
    ...main,
    authors: found.authors.length > 0 ? found.authors : typed.authors,
  }
  for (const field of FILLED) result[field] ||= other[field]
  return result
}

/** What a list of references should say about this kind of source, but this one lacks. */
export function gapsOf({ type, authors, year, container, publisher, doi, url }: SourceInput): string[] {
  const gaps: [boolean, string][] = [
    [authors.length === 0, 'authors'],
    [!year, 'year'],
    [type === 'ARTICLE' && !container, 'journal'],
    [type === 'CONFERENCE' && !container, 'conference or book'],
    [type === 'BOOK' && !publisher, 'publisher'],
    [type === 'WEBSITE' && !url && !doi, 'web address'],
  ]
  return gaps.filter(([isMissing]) => isMissing).map(([, name]) => name)
}

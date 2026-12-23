import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'
import { CITATION_NODE, readCites, type Cite } from './cites'
import { letter } from './formats'
import { textOf } from './numbering'
import { isReferencesTitle } from './paper-parts'
import { apaYear, pageText, referenceText, surnamesOf } from './references'
import type { PaperDetails, PaperFormat, PaperSource } from './types'

/*
 * What citations look like in the text and which sources are listed, worked out from the text and
 * the format each time: adding a citation or changing the format renumbers everything.
 */

/** What the citations depend on. */
export type CitedPaper = Pick<PaperDetails, 'format' | 'sources'>

/** A source in the list of references. */
export interface Reference {
  id: string
  /** "[1]" or "1."; null in formats that list by name. */
  label: string | null
  text: JSONContent[]
}

export interface Citations {
  /** Only sources that are cited, in the order the format lists them. */
  references: Reference[]
  /** How a citation is written in the text. */
  textOf: (cites: readonly Cite[]) => string
}

/** The keys cited in the text, each once, in the order they first appear. */
export function citedIn(doc: ProseMirrorNode): string[] {
  const ids = new Set<string>()
  doc.descendants((node) => {
    if (node.type.name !== CITATION_NODE) return
    for (const { id } of readCites(node.attrs.cites)) ids.add(id)
  })
  return [...ids]
}

/** The keys cited in saved text, as often as they are cited. */
export function citedInJson(node: JSONContent): string[] {
  if (node.type === CITATION_NODE) return readCites(node.attrs?.cites).map(({ id }) => id)
  return (node.content ?? []).flatMap(citedInJson)
}

// ── The order of the list ───────────────────────────────────────────────────

const { compare } = new Intl.Collator('en', { sensitivity: 'base' })

/** By author, then year, then title; without an author by title, not counting its first "The". */
function sortByName(sources: PaperSource[]): PaperSource[] {
  const title = (source: PaperSource) => source.title.replace(/^(a|an|the)\s+/i, '')
  const name = (source: PaperSource) =>
    source.authors.length > 0 ? source.authors.join(' ').replaceAll(',', '') : title(source)
  return [...sources].sort(
    (a, b) =>
      compare(name(a), name(b)) || compare(a.year, b.year) || compare(title(a), title(b)),
  )
}

// ── In the text ─────────────────────────────────────────────────────────────

/** Where a source should be but is not: it was deleted, or the citation came from elsewhere. */
const MISSING = '?'

/** [1], [3]–[5] in IEEE; [1, 3–5] in ACM and Springer. */
function numbersText(
  cites: readonly Cite[],
  numbers: ReadonlyMap<string, number>,
  format: PaperFormat,
): string {
  const items = cites
    .map(({ id, page }) => ({ number: numbers.get(id) ?? Infinity, page: pageText(page) }))
    .sort((a, b) => (a.number === b.number ? 0 : a.number - b.number))
  const isIeee = format === 'IEEE'
  const write = ({ number, page }: { number: number; page: string }) => {
    const text = [number === Infinity ? MISSING : String(number), page].filter(Boolean).join(', ')
    return isIeee ? `[${text}]` : text
  }

  const parts: string[] = []
  for (let start = 0; start < items.length; ) {
    let end = start
    while (
      end + 1 < items.length &&
      items[end].number !== Infinity &&
      !items[end].page &&
      !items[end + 1].page &&
      items[end + 1].number === items[end].number + 1
    ) {
      end += 1
    }
    // Two in a row are written out, three or more shortened.
    if (end - start < 2) end = start
    parts.push(end === start ? write(items[start]) : `${write(items[start])}–${write(items[end])}`)
    start = end + 1
  }
  if (isIeee) return parts.join(', ')
  // A page has a comma of its own.
  return `[${parts.join(items.some(({ page }) => page) ? '; ' : ', ')}]`
}

/** "LeCun", "LeCun & Bengio", "LeCun et al."; empty without an author. */
function shortNames(source: PaperSource, and: string): string {
  const names = surnamesOf(source)
  if (names.length > 2) return `${names[0]} et al.`
  return names.join(` ${and} `)
}

/** The first words of a title, for works without an author. */
const shortTitle = ({ title }: PaperSource) =>
  title.split(/\s+/).slice(0, 4).join(' ').replace(/[,.:;]$/, '')

/** (LeCun et al., 2015, p. 5) */
function apaText(source: PaperSource, page: string, suffix: string): string {
  const names = shortNames(source, '&')
  const start = names ? `${names},` : `“${shortTitle(source)},”`
  const end = pageText(page)
  return `${start} ${apaYear(source, suffix)}${end && `, ${end}`}`
}

/** (LeCun et al. 5), with the title too when these authors have more works in the list. */
function mlaText(source: PaperSource, page: string, needsTitle: boolean): string {
  const names = shortNames(source, 'and')
  const title = needsTitle || !names ? `“${shortTitle(source)}”` : ''
  const pages = page.replace(/\s*[-–—]+\s*/g, '-')
  return [[names, title].filter(Boolean).join(', '), pages].filter(Boolean).join(' ')
}

/** Of works that would be cited alike: which one each is (0, 1…), in the order of the list. */
function alike(sources: PaperSource[], keyOf: (source: PaperSource) => string) {
  const groups = new Map<string, PaperSource[]>()
  for (const source of sources) {
    const key = keyOf(source)
    groups.set(key, [...(groups.get(key) ?? []), source])
  }
  const places = new Map<string, number>()
  for (const group of groups.values()) {
    if (group.length > 1) group.forEach(({ id }, index) => places.set(id, index))
  }
  return places
}

/** `cited`: the keys in the text, in the order they first appear. */
export function citePaper(cited: readonly string[], { format, sources }: CitedPaper): Citations {
  const byId = new Map(sources.map((source) => [source.id, source]))
  const inOrder = [...new Set(cited)].flatMap((id) => byId.get(id) ?? [])
  // Only IEEE lists them as they come; the official styles of the others sort them.
  const list = format === 'IEEE' ? inOrder : sortByName(inOrder)

  if (format === 'APA' || format === 'MLA') {
    const sameYear = alike(list, (source) => `${shortNames(source, '&')}|${source.year}`)
    const sameNames = alike(list, (source) => shortNames(source, 'and'))
    const suffixOf = ({ id, authors }: PaperSource) => {
      const index = authors.length > 0 ? sameYear.get(id) : undefined
      return index === undefined ? '' : letter(index + 1).toLowerCase()
    }
    return {
      references: list.map((source) => ({
        id: source.id,
        label: null,
        text: referenceText(source, format, suffixOf(source)),
      })),
      textOf: (cites) => {
        const place = ({ id }: Cite) => list.findIndex((source) => source.id === id)
        const texts = [...cites]
          .sort((a, b) => place(a) - place(b))
          .map(({ id, page }) => {
            const source = byId.get(id)
            if (!source) return MISSING
            if (format === 'APA') return apaText(source, page, suffixOf(source))
            return mlaText(source, page, sameNames.has(id))
          })
        return `(${texts.join('; ')})`
      },
    }
  }

  const numbers = new Map(list.map((source, index) => [source.id, index + 1]))
  return {
    references: list.map((source, index) => ({
      id: source.id,
      label: format === 'LNCS' ? `${index + 1}.` : `[${index + 1}]`,
      text: referenceText(source, format),
    })),
    textOf: (cites) => numbersText(cites, numbers, format),
  }
}

/**
 * The paper with its citations written out and the list under its "References" heading (as blocks
 * of the type "reference"), for its pages and Word.
 */
export function withCitations(doc: JSONContent, paper: CitedPaper): JSONContent {
  const { references, textOf: citationText } = citePaper(citedInJson(doc), paper)

  const written = (node: JSONContent): JSONContent => {
    if (node.type === CITATION_NODE) {
      const text = citationText(readCites(node.attrs?.cites))
      return { type: 'text', text, ...(node.marks && { marks: node.marks }) }
    }
    return node.content ? { ...node, content: node.content.map(written) } : node
  }

  const blocks = (doc.content ?? []).map(written)
  const heading = blocks.findIndex(
    (block) => block.type === 'heading' && isReferencesTitle(textOf(block)),
  )
  if (heading !== -1) {
    const list = references.map(({ label, text }) => ({
      type: 'reference',
      attrs: { label },
      content: text,
    }))
    blocks.splice(heading + 1, 0, ...list)
  }
  return { ...doc, content: blocks }
}

/** One line about a source, for lists to choose from: "LeCun et al., 2015 · Nature". */
export function sourceSummary(source: PaperSource): string {
  const who = [shortNames(source, 'and'), source.year].filter(Boolean).join(', ')
  return [who, source.container || source.publisher].filter(Boolean).join(' · ')
}

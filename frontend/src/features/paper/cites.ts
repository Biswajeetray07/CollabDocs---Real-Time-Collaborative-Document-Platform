/*
 * What a citation in the text holds: the keys of its sources. Written as "[@lecun2015deep, p. 5]"
 * for the assistant and wherever the paper's format is not known; ai-service/app/prosemirror.py
 * writes stored papers the same way.
 */

/** The editor's node type for a citation; its `cites` attribute is written by writeCites. */
export const CITATION_NODE = 'citation'

export interface Cite {
  /** The key of a source of this paper. */
  id: string
  /** The page or pages referred to ("5", "5-7"); empty for the whole work. */
  page: string
}

/** Characters a page may not have: they would end the citation, or the HTML around it. */
export const NOT_IN_PAGE = /[;[\]&<>"]/g

const ONE = String.raw`@[a-z0-9-]+(?:, pp?\. ?[^;[\]&<>"]{1,50})?`
const CITATION = new RegExp(String.raw`\[${ONE}(?:; ?${ONE})*\]`, 'g')

/** From the attribute a citation is saved with. */
export function readCites(value: unknown): Cite[] {
  try {
    const saved: unknown = JSON.parse(String(value))
    if (!Array.isArray(saved)) return []
    return saved.flatMap((item: Partial<Cite> | null) =>
      typeof item?.id === 'string' ? [{ id: item.id, page: String(item.page ?? '') }] : [],
    )
  } catch {
    return []
  }
}

export const writeCites = (cites: readonly Cite[]) =>
  JSON.stringify(cites.map(({ id, page }) => ({ id, page })))

export function citeText(cites: readonly Cite[]): string {
  return `[${cites.map(({ id, page }) => `@${id}${page && `, p. ${page}`}`).join('; ')}]`
}

function parseCiteText(text: string): Cite[] {
  return text
    .slice(1, -1)
    .split(';')
    .map((part) => {
      const [id, ...page] = part.trim().slice(1).split(', ')
      return { id, page: page.join(', ').replace(/^pp?\. ?/, '').trim() }
    })
}

/**
 * Turns the citations in a piece of HTML text into what the editor reads as one. Documents
 * without citations keep the text inside.
 */
export function citesToHtml(html: string): string {
  return html.replace(CITATION, (text) => {
    const cites = writeCites(parseCiteText(text)).replaceAll('"', '&quot;')
    return `<cite data-cites="${cites}">${text}</cite>`
  })
}

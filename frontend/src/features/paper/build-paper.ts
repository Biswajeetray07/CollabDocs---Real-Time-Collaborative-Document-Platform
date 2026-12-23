import { DOMSerializer, Fragment, type Schema } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'
import { withCitations } from './citations'
import { paperFormats } from './formats'
import { withLabels } from './numbering'
import { distinct, joinNames, splitPaper, withoutIntroductionHeading } from './paper-parts'
import type { PaperDetails } from './types'

/*
 * A paper put together as its format wants it: title and authors, abstract, text, references.
 * Plain elements, styled by paper.css; lay-out-pages.ts puts them on pages.
 */

/** A part of the paper that starts on a new page. */
export interface PaperSection {
  /** Across the whole page, above the columns. */
  front?: HTMLElement
  flow: HTMLElement[]
}

export function element(
  tag: string,
  className: string,
  ...children: (Node | string)[]
): HTMLElement {
  const made = document.createElement(tag)
  if (className) made.className = className
  made.append(...children)
  return made
}

const line = (className: string, ...children: (Node | string)[]) =>
  element('p', className, ...children)

const plainLines = (texts: string[]) => texts.filter(Boolean).map((text) => line('', text))

/** The title and who wrote it, as the format prints them. Also above the text while writing. */
export function titleBlock(name: string, details: PaperDetails): HTMLElement {
  const { format, authors, instructor, course, dueDate } = details
  const title = line('paper-title', name)
  const names = authors.map((author) => author.name)
  const places = distinct(authors.map((author) => author.affiliation))

  switch (format) {
    case 'IEEE':
    case 'ACM': {
      const blocks = authors.map((author) =>
        element(
          'div',
          'paper-author',
          line('paper-author-name', author.name),
          ...(author.affiliation ? [line('paper-affiliation', author.affiliation)] : []),
          ...(author.email ? [line('paper-email', author.email)] : []),
        ),
      )
      return element('div', 'paper-front', title, element('div', 'paper-authors', ...blocks))
    }
    case 'LNCS': {
      // With several universities, a small number says who is where.
      const number = (place: string) =>
        place && places.length > 1 ? [element('sup', '', String(places.indexOf(place) + 1))] : []
      const people = authors.flatMap((author, index) => {
        const isLast = index === authors.length - 1
        const before = index === 0 ? '' : isLast ? ' and ' : ', '
        return [before, author.name, ...number(author.affiliation)]
      })
      const emails = distinct(authors.map((author) => author.email))
      return element(
        'div',
        'paper-front',
        title,
        line('paper-author-name', ...people),
        ...places.map((place) => line('paper-affiliation', ...number(place), ` ${place}`)),
        ...(emails.length > 0 ? [line('paper-email', emails.join(', '))] : []),
      )
    }
    case 'APA':
      return element(
        'div',
        'paper-front',
        title,
        ...plainLines([joinNames(names, true), ...places, course, instructor, dueDate]),
      )
    case 'MLA':
      return element(
        'div',
        'paper-front',
        ...plainLines([...names, instructor, course, dueDate]),
        title,
      )
  }
}

/** One source in the list of references. Also in the text while writing. */
export function referenceElement(
  schema: Schema,
  label: string | null,
  text: JSONContent[],
): HTMLElement {
  const content = DOMSerializer.fromSchema(schema).serializeFragment(Fragment.fromJSON(schema, text))
  const number = label ? [element('span', 'paper-reference-number', label)] : []
  const made = line('', ...number, content)
  made.dataset.type = 'reference'
  return made
}

/** Third-level headings that start their paragraph instead of having a line of their own. */
function runIn(blocks: HTMLElement[], end: string): HTMLElement[] {
  return blocks.filter((block, index) => {
    const next = blocks[index + 1]
    if (block.tagName !== 'H3' || next?.tagName !== 'P' || next.dataset.type) return true
    const stop = /[.:!?]$/.test((block.textContent ?? '').trim()) ? ' ' : `${end} `
    next.prepend(element('span', 'paper-run-in', ...block.childNodes, stop))
    next.classList.add('paper-starts-run-in')
    return false
  })
}

export function buildPaper(
  schema: Schema,
  name: string,
  details: PaperDetails,
  doc: JSONContent,
): PaperSection[] {
  const { format, keywords } = details
  const { runInEnd } = paperFormats[format]
  const parts = splitPaper(withCitations(doc, details))
  const serializer = DOMSerializer.fromSchema(schema)

  const render = (blocks: JSONContent[]) => {
    const made = blocks.map((block) => {
      const label = block.attrs?.label as string | null | undefined
      if (block.type === 'reference') {
        return referenceElement(schema, label ?? null, block.content ?? [])
      }
      const drawn = serializer.serializeNode(schema.nodeFromJSON(block)) as HTMLElement
      // The number of an equation.
      if (label) drawn.dataset.label = label
      return drawn
    })
    return runInEnd === null ? made : runIn(made, runInEnd)
  }

  // Numbered together: a table among the references counts on from those in the text.
  const numbered =
    withLabels({ content: [...parts.body, ...parts.references] }, format).content ?? []
  const body = numbered.slice(0, parts.body.length)
  const references = numbered.slice(parts.body.length)

  const front = titleBlock(name, details)
  const abstract = render(parts.abstract)
  for (const block of abstract) block.classList.add('paper-abstract')
  /** Starts the abstract with its name, in the same line. */
  const nameAbstract = (label: string) => {
    if (abstract[0]?.tagName === 'P') abstract[0].prepend(element('span', 'paper-label', label))
  }
  const keywordsLine = (label: string, separator: string) =>
    keywords.length === 0
      ? []
      : [
          line('paper-keywords', element('span', 'paper-label', label), keywords.join(separator)),
        ]

  switch (format) {
    case 'IEEE': {
      nameAbstract('Abstract—')
      const text = render([...body, ...references])
      return [{ front, flow: [...abstract, ...keywordsLine('Index Terms—', ', '), ...text] }]
    }
    case 'ACM': {
      const flow = render([...body, ...references])
      if (keywords.length > 0) {
        flow.unshift(element('h1', '', 'Keywords'), line('', keywords.join(', ')))
      }
      if (abstract.length > 0) flow.unshift(element('h1', '', 'Abstract'), ...abstract)
      return [{ front, flow }]
    }
    case 'LNCS': {
      nameAbstract('Abstract. ')
      const text = render([...body, ...references])
      return [{ flow: [front, ...abstract, ...keywordsLine('Keywords: ', ' · '), ...text] }]
    }
    case 'APA': {
      const sections: PaperSection[] = [{ flow: [front] }]
      if (abstract.length > 0) {
        const label = element('h1', '', 'Abstract')
        sections.push({ flow: [label, ...abstract, ...keywordsLine('Keywords: ', ', ')] })
      }
      const text = render(withoutIntroductionHeading(body))
      sections.push({ flow: [line('paper-title', name), ...text] })
      if (references.length > 0) sections.push({ flow: render(references) })
      return sections
    }
    case 'MLA': {
      // MLA papers have no abstract and no keywords.
      const sections: PaperSection[] = [{ flow: [front, ...render(body)] }]
      if (references.length > 0) {
        const works = render(references.slice(1))
        sections.push({ flow: [line('paper-title', 'Works Cited'), ...works] })
      }
      return sections
    }
  }
}

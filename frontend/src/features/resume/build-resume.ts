import { DOMSerializer, type Schema } from '@tiptap/pm/model'
import type { JSONContent } from '@tiptap/react'
import { element } from '@/features/paper/build-paper'
import { emptyPage, layOutPages } from '@/features/paper/lay-out-pages'
import { loadWebFonts } from '@/lib/web-fonts'
import { lookOf } from './designs'
import { ENTRY_NODE, readEntry } from './entries'
import { CONTACT_SEPARATOR, contactsOf, printedBlocks, splitName } from './resume-parts'
import type { ResumeDetails } from './types'

/*
 * A resume on real pages, for Page view and its PDF: plain elements, styled by resume.css and by
 * what can be changed about a design (designs.ts).
 */

/** Everything a resume is printed in; the thin one is for the name in Modern. */
const FACES = ['', 'bold ', 'italic ', 'italic bold ', '300 ']

export async function resumePages(
  schema: Schema,
  details: ResumeDetails,
  doc: JSONContent,
): Promise<HTMLElement[]> {
  const { design, paperSize } = details
  const { font, size, accent, margins, lineHeight, gap } = lookOf(details)
  const { web } = font
  // Before measuring: with another font the lines break elsewhere.
  if (web) await loadWebFonts([web.family], FACES.map((face) => `${face}12px "${web.name}"`))

  const serializer = DOMSerializer.fromSchema(schema)
  const flow = printedBlocks(doc).map((block) => {
    const node = schema.nodeFromJSON(block)
    if (block.type !== ENTRY_NODE) return serializer.serializeNode(node) as HTMLElement
    return entryElement(serializer.serializeFragment(node.content), block.attrs, design)
  })
  return layOutPages([{ front: header(details), flow }], () => {
    const page = emptyPage('resume-page', paperSize)
    page.dataset.design = design
    page.style.fontFamily = font.css
    page.style.fontSize = `${size}pt`
    page.style.padding = margins.map((width) => `${width}pt`).join(' ')
    page.style.setProperty('--resume-accent', accent)
    page.style.setProperty('--resume-line-height', String(lineHeight))
    page.style.setProperty('--resume-gap', String(gap))
    return page
  })
}

/** Whose resume it is and how to reach them. */
function header(details: ResumeDetails): HTMLElement {
  const { fullName, headline, design } = details
  const [first, last] = splitName(fullName)
  const name = design === 'MODERN' ? [first, element('strong', '', last)] : [fullName]

  const contacts = contactsOf(details).flatMap(({ text, url }, index) => {
    const contact = element(url ? 'a' : 'span', '', text)
    if (url) contact.setAttribute('href', url)
    return index === 0 ? [contact] : [CONTACT_SEPARATOR, contact]
  })
  return element(
    'div',
    'resume-header',
    ...(fullName ? [element('p', 'resume-name', ...name)] : []),
    ...(headline ? [element('p', 'resume-headline', headline)] : []),
    ...(contacts.length > 0 ? [element('p', 'resume-contacts', ...contacts)] : []),
  )
}

/** Title and dates in one line, organisation and place below; Compact has all of it in one line. */
function entryElement(
  title: Node,
  attrs: JSONContent['attrs'],
  design: ResumeDetails['design'],
): HTMLElement {
  const { organisation, place, dates } = readEntry(attrs)
  const row = (left: (Node | string)[], right: string) =>
    element('div', 'resume-row', element('div', '', ...left), element('div', '', right))
  const boldTitle = element('span', 'resume-title', title)

  if (design === 'COMPACT') {
    const comma = boldTitle.textContent && organisation ? ', ' : ''
    const right = [place, dates].filter(Boolean).join(' · ')
    return element('div', 'resume-entry', row([boldTitle, comma, organisation], right))
  }
  return element(
    'div',
    'resume-entry',
    row([boldTitle], dates),
    ...(organisation || place ? [row([organisation], place)] : []),
  )
}

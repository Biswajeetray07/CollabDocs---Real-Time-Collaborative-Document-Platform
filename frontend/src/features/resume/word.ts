import type { JSONContent } from '@tiptap/react'
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  Packer,
  Paragraph,
  TextRun,
  type IRunOptions,
} from 'docx'
import { clean, TOP, wordWriter, type EntryLook } from '@/features/editor/export-word'
import { A4, CODE_FONT, LETTER, twips } from '@/features/paper/word-styles'
import { lookOf } from './designs'
import { ENTRY_NODE } from './entries'
import { CONTACT_SEPARATOR, contactsOf, printedBlocks, splitName } from './resume-parts'
import type { ResumeDetails } from './types'

/*
 * A resume as a Word file, with the measurements of resume.css and what can be changed about a
 * design (designs.ts). Its headings are Word's own heading styles, so programs that read job
 * applications find the sections.
 */

interface DesignLook {
  color: string
  isCentred: boolean
  name: IRunOptions
  /** The last word of the name, where it differs. */
  lastName: IRunOptions
  headline: IRunOptions
  contacts: IRunOptions
  section: IRunOptions
  /** Below the name of a section. */
  rule: string
  entry: EntryLook
}

const GREY = '5D5D5D'

/** `em` turns a size of resume.css into Word's; `accent` is a colour as Word writes it. */
function designLook(
  design: ResumeDetails['design'],
  em: (size: number) => number,
  accent: string,
): DesignLook {
  switch (design) {
    case 'CLASSIC':
      return {
        color: '000000',
        isCentred: true,
        name: { size: em(2.2), bold: true, smallCaps: true, color: accent },
        lastName: {},
        headline: {},
        contacts: { size: em(0.91) },
        section: { size: em(1.15), smallCaps: true, color: accent },
        rule: accent,
        entry: {
          isOneLine: false,
          before: 100,
          organisation: { italics: true, size: em(0.95) },
          place: { italics: true, size: em(0.95) },
          dates: {},
        },
      }
    case 'MODERN':
      return {
        color: '333333',
        isCentred: true,
        name: { size: em(3), color: GREY },
        lastName: { bold: true, color: '333333' },
        headline: { smallCaps: true, color: accent },
        contacts: { size: em(0.9), color: GREY },
        section: { size: em(1.45), bold: true, color: accent },
        rule: GREY,
        entry: {
          isOneLine: false,
          before: 90,
          organisation: { color: GREY },
          place: { italics: true, color: GREY },
          dates: { italics: true, color: accent },
        },
      }
    case 'COMPACT':
      return {
        color: '000000',
        isCentred: false,
        name: { size: em(1.8), bold: true, color: accent },
        lastName: {},
        headline: {},
        contacts: {},
        section: { size: em(1), bold: true, allCaps: true, color: accent },
        rule: accent,
        entry: { isOneLine: true, before: 80, organisation: {}, place: {}, dates: {} },
      }
  }
}

const BELOW_ENTRY = ['bulletList', 'orderedList', 'taskList', 'paragraph']

export function resumeDocument(name: string, details: ResumeDetails, doc: JSONContent): Document {
  const { font, size, accent, margins, lineHeight, gap } = lookOf(details)
  // Word's sizes are in half points.
  const em = (factor: number) => Math.round(size * 2 * factor)
  const look = designLook(details.design, em, accent.slice(1))
  const space = (normal: number) => Math.round(normal * gap)

  const page = details.paperSize === 'A4' ? A4 : LETTER
  const [vertical, horizontal] = margins.map(twips)

  const { blocks, lists } = wordWriter({
    width: twips(page.width) - 2 * horizontal,
    listStep: 360,
    codeFont: CODE_FONT,
    isPaper: true,
    hasGrid: false,
    entry: { ...look.entry, before: space(look.entry.before) },
  })
  const text = printedBlocks(doc).flatMap((block, index, all) => {
    const hasTextBelow = BELOW_ENTRY.includes(all[index + 1]?.type ?? '')
    return blocks(
      block.type === ENTRY_NODE ? { ...block, attrs: { ...block.attrs, hasTextBelow } } : block,
      TOP,
    )
  })
  const children = [...header(details, look), ...text]

  const heading = {
    run: { font: font.word, size: em(1), bold: true, color: look.color },
    paragraph: { spacing: { before: space(120), after: space(40) }, keepNext: true },
  }
  return new Document({
    title: clean(name),
    creator: clean(details.fullName) || 'CollabDocs',
    styles: {
      default: {
        document: {
          run: { font: font.word, size: em(1), color: look.color },
          // 240 is one line.
          paragraph: { spacing: { line: Math.round(250 * lineHeight), after: space(30) } },
        },
        heading1: {
          run: { font: font.word, ...look.section },
          paragraph: {
            spacing: { before: space(160), after: space(60) },
            keepNext: true,
            border: { bottom: { style: BorderStyle.SINGLE, size: 6, space: 1, color: look.rule } },
          },
        },
        heading2: heading,
        heading3: heading,
      },
    },
    numbering: { config: lists },
    sections: [
      {
        properties: {
          page: {
            size: { width: twips(page.width), height: twips(page.height) },
            margin: { top: vertical, bottom: vertical, left: horizontal, right: horizontal },
          },
        },
        // Word wants at least one paragraph.
        children: children.length > 0 ? children : [new Paragraph({})],
      },
    ],
  })
}

/** Whose resume it is and how to reach them. In the text: many programs skip Word's page header. */
function header(details: ResumeDetails, look: DesignLook): Paragraph[] {
  const { fullName, headline } = details
  const line = (children: (TextRun | ExternalHyperlink)[]) =>
    new Paragraph({
      alignment: look.isCentred ? AlignmentType.CENTER : AlignmentType.LEFT,
      children,
    })

  const [first, last] = splitName(fullName)
  const contacts = contactsOf(details).flatMap(({ text, url }, index) => {
    const run = new TextRun({ ...look.contacts, text: clean(text) })
    const contact = url ? new ExternalHyperlink({ link: url, children: [run] }) : run
    if (index === 0) return [contact]
    return [new TextRun({ ...look.contacts, text: CONTACT_SEPARATOR }), contact]
  })
  return [
    ...(fullName
      ? [
          line([
            new TextRun({ ...look.name, text: clean(first) }),
            new TextRun({ ...look.name, ...look.lastName, text: clean(last) }),
          ]),
        ]
      : []),
    ...(headline ? [line([new TextRun({ ...look.headline, text: clean(headline) })])] : []),
    ...(contacts.length > 0 ? [line(contacts)] : []),
  ]
}

export const resumeToWord = (
  name: string,
  details: ResumeDetails,
  doc: JSONContent,
): Promise<Blob> => Packer.toBlob(resumeDocument(name, details, doc))

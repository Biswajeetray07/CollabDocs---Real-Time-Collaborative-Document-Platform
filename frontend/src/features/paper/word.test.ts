import type { JSONContent } from '@tiptap/react'
import { Packer } from 'docx'
import { describe, expect, it } from 'vitest'
import { writeCites } from './cites'
import type { PaperDetails, PaperFormat } from './types'
import { paperDocument, setText } from './word'

const text = (value: string, ...marks: string[]): JSONContent => ({
  type: 'text',
  text: value,
  ...(marks.length > 0 && { marks: marks.map((type) => ({ type })) }),
})
const paragraph = (value: string): JSONContent => ({ type: 'paragraph', content: [text(value)] })
const heading = (level: number, title: string): JSONContent => ({
  type: 'heading',
  attrs: { level },
  content: [text(title)],
})
const equation: JSONContent = { type: 'equation', attrs: { latex: 'E = mc^2' } }

const FORMATS: PaperFormat[] = ['IEEE', 'ACM', 'LNCS', 'APA', 'MLA']

/** Which paragraphs start at the margin. */
const flush = (format: PaperFormat, ...nodes: JSONContent[]) =>
  setText(nodes, format)
    .filter(({ type }) => type === 'paragraph')
    .map(({ attrs }) => Boolean(attrs?.isFlush))

describe('the text of a paper for Word', () => {
  it('indents paragraphs as the format does', () => {
    const nodes = [heading(1, 'Method'), paragraph('One.'), paragraph('Two.'), equation, paragraph('so')]
    expect(flush('IEEE', ...nodes)).toEqual([false, false, true])
    expect(flush('ACM', ...nodes)).toEqual([true, false, true])
    expect(flush('LNCS', ...nodes)).toEqual([true, false, true])
    expect(flush('APA', ...nodes)).toEqual([false, false, true])
  })

  it('starts paragraphs with their third-level heading', () => {
    const nodes = [heading(3, 'Cleaning'), paragraph('We did.')]
    expect(setText(nodes, 'IEEE').map(({ content }) => content)).toEqual([
      [text('Cleaning', 'italic'), text(': ', 'italic'), text('We did.')],
    ])
    expect(setText(nodes, 'LNCS')[0].content?.[1]).toEqual(text('. ', 'bold'))
    // It has a line of its own here, and wherever no paragraph follows.
    expect(setText(nodes, 'APA')).toEqual(nodes)
    expect(setText([heading(3, 'Cleaning'), equation], 'IEEE')).toHaveLength(2)
  })

  it('sets the captions of APA in italics, but not their number', () => {
    const lineBreak = { type: 'hardBreak' }
    const caption = {
      type: 'tableCaption',
      content: [text('Table 1', 'bold'), lineBreak, text('Results')],
    }
    expect(setText([caption], 'APA')[0].content).toEqual([
      text('Table 1', 'bold'),
      lineBreak,
      text('Results', 'italic'),
    ])
    expect(setText([caption], 'IEEE')).toEqual([caption])
  })
})

describe('a paper in Word', () => {
  const author = (name: string) => ({ name, affiliation: `${name} University`, email: 'a@example.com' })
  const details = (format: PaperFormat): PaperDetails => ({
    format,
    authors: ['Asha Rao', 'Ben Lee', 'Chen Wu', 'Dora Diaz'].map(author),
    keywords: ['editing', 'CRDT'],
    instructor: 'Dr. Smith',
    course: 'CS 101',
    dueDate: '1 May 2026',
    sources: [
      {
        id: 'one',
        type: 'BOOK',
        title: 'A book',
        authors: ['LeCun, Yann'],
        year: '2015',
        container: '',
        volume: '',
        issue: '',
        pages: '',
        publisher: 'Press',
        edition: '',
        doi: '',
        url: '',
        accessed: '',
      },
    ],
  })
  const cell = (type: string, value: string) => ({ type, content: [paragraph(value)] })
  const doc: JSONContent = {
    type: 'doc',
    content: [
      heading(1, 'Abstract'),
      paragraph('Short.'),
      heading(1, 'Introduction'),
      {
        type: 'paragraph',
        content: [
          text('It works '),
          { type: 'citation', attrs: { cites: writeCites([{ id: 'one', page: '5' }]) } },
        ],
      },
      equation,
      { type: 'tableCaption', content: [text('Results')] },
      {
        type: 'table',
        content: [
          { type: 'tableRow', content: [cell('tableHeader', 'Method'), cell('tableHeader', 'Score')] },
          { type: 'tableRow', content: [cell('tableCell', 'Ours'), cell('tableCell', '91%')] },
        ],
      },
      { type: 'orderedList', content: [{ type: 'listItem', content: [paragraph('First')] }] },
      heading(1, 'References'),
    ],
  }

  it.each(FORMATS)('can be written in %s', async (format) => {
    const file = await Packer.toBase64String(paperDocument('Fast & Safe', details(format), doc))
    expect(file.length).toBeGreaterThan(1000)
  })

  it.each(FORMATS)('can be written in %s with nothing in it', async (format) => {
    const empty = { ...details(format), authors: [], keywords: [], instructor: '', course: '', dueDate: '' }
    const file = await Packer.toBase64String(
      paperDocument('', empty, { type: 'doc', content: [{ type: 'paragraph' }] }),
    )
    expect(file.length).toBeGreaterThan(1000)
  })
})

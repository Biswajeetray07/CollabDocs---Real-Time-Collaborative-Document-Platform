import type { JSONContent } from '@tiptap/react'
import { describe, expect, it } from 'vitest'
import { checkPaper } from './check-paper'
import { CITATION_NODE, writeCites } from './cites'
import type { PaperDetails, PaperSource } from './types'

const text = (value: string): JSONContent[] => (value ? [{ type: 'text', text: value }] : [])
const heading = (value: string, level = 1): JSONContent => ({
  type: 'heading',
  attrs: { level },
  content: text(value),
})
const paragraph = (value: string, ...cited: string[]): JSONContent => ({
  type: 'paragraph',
  content: [
    ...text(value),
    ...cited.map((id) => ({
      type: CITATION_NODE,
      attrs: { cites: writeCites([{ id, page: '' }]) },
    })),
  ],
})

const source: PaperSource = {
  id: 'lee2020sleep',
  type: 'ARTICLE',
  title: 'Sleep and grades',
  authors: ['Lee, Ann'],
  year: '2020',
  container: 'Sleep',
  volume: '',
  issue: '',
  pages: '',
  publisher: '',
  edition: '',
  doi: '',
  url: '',
  accessed: '',
}
const details: PaperDetails = {
  format: 'IEEE',
  authors: [{ name: 'Asha Sharma', affiliation: 'IIT Delhi', email: '' }],
  keywords: ['sleep'],
  instructor: '',
  course: '',
  dueDate: '',
  sources: [source],
}
const complete = [
  heading('Abstract'),
  paragraph('We asked 88 students.'),
  heading('Introduction'),
  paragraph('Sleep matters ', 'lee2020sleep'),
  heading('References'),
]

const check = (content: JSONContent[], change: Partial<PaperDetails> = {}, name = 'Sleep') =>
  checkPaper({ type: 'doc', content }, name, { ...details, ...change })
const textsOf = (...args: Parameters<typeof check>) => check(...args).map((issue) => issue.text)

describe('checkPaper', () => {
  it('finds nothing in a complete paper', () => {
    expect(check(complete)).toEqual([])
  })

  it('asks for what the format prints', () => {
    const empty = { authors: [], keywords: [] }
    expect(textsOf(complete, empty, 'Untitled research paper')).toEqual([
      'The paper has no title yet: rename the document',
      'No authors',
      'No index terms',
    ])
    expect(textsOf(complete, { ...empty, format: 'APA', course: 'PSY 101' })).toEqual([
      'No authors',
      'APA 7 prints these on the first page, but they are empty: teacher, date',
    ])
    expect(textsOf(complete.slice(2))).toEqual(['No abstract'])
  })

  it('checks the abstract by the format', () => {
    const long = [heading('Abstract'), paragraph('word '.repeat(251), 'lee2020sleep')]
    const [tooLong, cites] = check([...long, ...complete.slice(2)])
    expect(tooLong).toEqual({
      text: 'The abstract has 251 words; IEEE papers have at most 250',
      block: 0,
    })
    expect(cites.text).toContain('The abstract cites a source')

    const course = { course: 'A', instructor: 'B', dueDate: 'C' }
    expect(textsOf(complete, { ...course, format: 'MLA' })).toEqual([
      'MLA 9 papers have no abstract: the pages leave it out',
    ])
  })

  it('finds empty sections, skipped levels and tables without a caption', () => {
    const caption = { type: 'tableCaption', content: text('Hours of sleep') }
    const table = { type: 'table' }
    const content = [
      ...complete.slice(0, 4),
      heading('Method'),
      // Has a subsection, so only that one is empty.
      heading('Students', 3),
      paragraph(' '),
      heading('Results'),
      caption,
      table,
      table,
      heading(''),
      heading('References'),
    ]
    expect(check(content)).toEqual([
      {
        text: 'This is a Heading 3 right under a Heading 1: a level is missing',
        quote: 'Students',
        block: 5,
      },
      { text: 'Nothing is written in this section', quote: 'Students', block: 5 },
      { text: 'A table without a caption', block: 10 },
      { text: 'An empty heading', block: 11 },
    ])
  })

  it('finds what was left in brackets, but not in code or formulas', () => {
    const code = { type: 'text', text: '[i in items]', marks: [{ type: 'code' }] }
    const formula = { type: 'math', attrs: { latex: '[a + b]' } }
    const body = [
      paragraph('Sleep helps memory [citation needed]. We asked [how many students?].'),
      { type: 'paragraph', content: [...text('Well [sic] '), code, formula] },
    ]
    expect(check([...complete.slice(0, 4), ...body, heading('References')])).toEqual([
      { text: 'A claim that needs a source', quote: 'Sleep helps memory', block: 4 },
      { text: 'A note in brackets to fill in', quote: '[how many students?]', block: 4 },
    ])
  })

  it('checks the citations and their sources', () => {
    const other = { ...source, id: 'kim2021', title: 'Naps', year: '', container: '' }
    const content = [
      ...complete.slice(0, 3),
      paragraph('As shown [1], [2–4] ', 'kim2021', 'gone2000'),
      heading('References'),
      paragraph('[1] A. Lee, Sleep and grades.'),
    ]
    expect(check(content, { sources: [source, other] })).toEqual([
      { text: 'A citation of a source that was deleted', block: 3 },
      {
        text: 'Citations typed as text (2): cite with @, or use “Find references” in the assistant',
        quote: '[1]',
        block: 3,
      },
      {
        text: 'A typed list of references: “Find references” in the assistant makes sources of it',
        block: 4,
      },
      {
        text: 'A source nobody cites: it will not be in the list of references',
        quote: 'Sleep and grades',
        block: null,
      },
      { text: 'A source without year, journal', quote: 'Naps', block: null },
    ])
    expect(textsOf(complete.slice(0, 4))).toEqual(['No heading “References” for the list to go under'])
    const uncited = [...complete.slice(0, 3), paragraph('Sleep matters.'), heading('References')]
    expect(textsOf(uncited, { sources: [] })).toEqual(['The text cites no source'])
  })
})

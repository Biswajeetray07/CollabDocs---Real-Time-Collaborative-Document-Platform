import type { JSONContent } from '@tiptap/react'
import { describe, expect, it } from 'vitest'
import { writeCites } from './cites'
import { combine, gapsOf, soughtOf, type FoundReference } from './found-reference'
import { linkReferences } from './link-references'
import type { SourceInput } from './types'

const text = (value: string, ...marks: string[]): JSONContent => ({
  type: 'text',
  text: value,
  ...(marks.length > 0 && { marks: marks.map((type) => ({ type })) }),
})
const line = (...content: (string | JSONContent)[]): JSONContent => ({
  type: 'paragraph',
  content: content.map((part) => (typeof part === 'string' ? text(part) : part)),
})
const heading = (value: string): JSONContent => ({
  type: 'heading',
  attrs: { level: 1 },
  content: [text(value)],
})
/** A citation of the references with these numbers; "1:5" is page 5 of the first. */
const cite = (...cites: string[]): JSONContent => ({
  type: 'citation',
  attrs: {
    cites: writeCites(
      cites.map((one) => {
        const [number, page = ''] = one.split(':')
        return { id: `source-${number}`, page }
      }),
    ),
  },
})

const source: SourceInput = {
  type: 'ARTICLE',
  title: 'Deep learning',
  authors: ['Smith, J.'],
  year: '2015',
  container: 'Nature',
  volume: '',
  issue: '',
  pages: '',
  publisher: '',
  edition: '',
  doi: '',
  url: '',
  accessed: '',
}
const reference = (number: number | null, ...blocks: number[]): FoundReference => ({
  number,
  blocks,
  original: '',
  isLong: false,
  source,
})

/** The changes are made as the editor makes them. Every block has one number unless given. */
function link(
  blocks: JSONContent[],
  references: FoundReference[],
  places = blocks.map((_block, index) => index),
) {
  const found = linkReferences(
    blocks,
    places,
    references,
    (index) => `source-${references[index].number}`,
  )
  const result = [...blocks]
  for (const { from, to, nodes } of [...found.changes].reverse()) {
    result.splice(from, to - from, ...nodes)
  }
  return { ...found, result }
}

/** One line of text with five references below it. */
function linkLine(...content: (string | JSONContent)[]) {
  const entries = [1, 2, 3, 4, 5]
  const blocks = [line(...content), heading('References'), ...entries.map((n) => line(`[${n}] Entry`))]
  const { result, ...rest } = link(blocks, entries.map((n) => reference(n, n + 2)))
  return { ...rest, content: result[0].content }
}

describe('linking typed citations', () => {
  it('reads single numbers, lists, ranges and pages', () => {
    const { content, linked } = linkLine('A [1], b [2, 3], c [1, 3–5], d [2]–[4], e [1, pp. 5-7].')
    expect(content).toEqual([
      text('A '),
      cite('1'),
      text(', b '),
      cite('2', '3'),
      text(', c '),
      cite('1', '3', '4', '5'),
      text(', d '),
      cite('2', '3', '4'),
      text(', e '),
      cite('1:5-7'),
      text('.'),
    ])
    expect(linked).toBe(5)
  })

  it('makes one citation of neighbours, with a space before it', () => {
    expect(linkLine('networks[1], [2][3].').content).toEqual([
      text('networks '),
      cite('1', '2', '3'),
      text('.'),
    ])
  })

  it('reads across formatting, and leaves the formatting around it alone', () => {
    const { content } = linkLine(text('Bold [', 'bold'), text('1', 'link'), text('] and on', 'bold'))
    expect(content).toEqual([text('Bold ', 'bold'), cite('1'), text(' and on', 'bold')])
  })

  it('leaves code, intervals and unknown numbers as they are', () => {
    const code = text('x[1]', 'code')
    const { content, unlinked, cited } = linkLine('In [0, 1], ', code, ' as [2, 99] or [3]')
    expect(content).toEqual([text('In [0, 1], '), code, text(' as [2, 99] or '), cite('3')])
    expect(unlinked).toEqual(['[2, 99]'])
    expect([...cited]).toEqual([2])
  })

  it('lists citations by name, but not other years', () => {
    const { unlinked } = linkLine('Known (Smith, 2020), later (in May 2021) and [1].')
    expect(unlinked).toEqual(['(Smith, 2020)'])
  })

  it('links inside lists and tables, and after the references', () => {
    const table = (cell: JSONContent) => ({
      type: 'table',
      content: [{ type: 'tableRow', content: [{ type: 'tableCell', content: [cell] }] }],
    })
    const blocks = [
      table(line('See [1]')),
      heading('References'),
      line('[1] Entry'),
      heading('Appendix'),
      line('More [1]'),
    ]
    expect(link(blocks, [reference(1, 3)]).result).toEqual([
      table(line('See ', cite('1'))),
      heading('References'),
      heading('Appendix'),
      line('More ', cite('1')),
    ])
  })

  it('does not choose between two entries with the same number', () => {
    const blocks = [line('See [1] and [2]'), heading('References'), line('a'), line('b'), line('c')]
    const { unlinked, linked } = link(blocks, [reference(1, 3), reference(1, 4), reference(2, 5)])
    expect(unlinked).toEqual(['[1]'])
    expect(linked).toBe(1)
  })
})

describe('the typed list of references', () => {
  it('stays when nothing cites it by number', () => {
    const blocks = [line('As (Smith, 2020) says'), heading('References'), line('Smith. Deep learning')]
    const { changes, keepsList } = link(blocks, [reference(null, 3)])
    expect(changes).toEqual([])
    expect(keepsList).toBe(true)
  })

  it('goes, but not what was not recognised', () => {
    const blocks = [line('See [1]'), heading('References'), line('[1] Entry'), line('A note')]
    const { result, left } = link(blocks, [reference(1, 3)])
    expect(result).toEqual([line('See ', cite('1')), heading('References'), line('A note')])
    expect(left).toEqual(['A note'])
  })

  it('keeps the numbers of list items that stay', () => {
    const item = (value: string) => ({ type: 'listItem', content: [line(value)] })
    const list = { type: 'orderedList', content: [item('One'), item('Two'), item('Three')] }
    const blocks = [line('See [1]'), heading('References'), list]
    // The items are blocks 3 to 5.
    const { result, left } = link(blocks, [reference(1, 3), reference(3, 5)], [0, 1, 2, 2, 2])
    expect(result.slice(2)).toEqual([line('[2] Two')])
    expect(left).toEqual(['Two'])
  })
})

describe('the record of a typed reference', () => {
  it('is looked for by the DOI arXiv gives each paper', () => {
    const typed = { ...reference(1, 1), original: 'J. Smith. arXiv preprint arXiv:1706.03762, 2017' }
    expect(soughtOf(typed)).toEqual({
      title: 'Deep learning',
      author: 'Smith',
      year: '2015',
      doi: '10.48550/arXiv.1706.03762',
    })
  })

  it('is completed with what was typed, and a preprint only adds to it', () => {
    const typed = { ...source, pages: '1-9' }
    const record = { ...source, authors: ['Smith, John'], container: 'Nature Reviews', volume: '5' }
    expect(combine(typed, record)).toEqual({ ...record, pages: '1-9' })

    const url = 'https://doi.org/10.48550/arXiv.1706.03762'
    const preprint: SourceInput = { ...record, type: 'WEBSITE', container: 'arXiv', volume: '', url }
    expect(combine(typed, preprint)).toEqual({ ...typed, authors: ['Smith, John'], url })
  })

  it('says what is missing for its type', () => {
    expect(gapsOf(source)).toEqual([])
    expect(gapsOf({ ...source, type: 'BOOK', authors: [], year: '' })).toEqual([
      'authors',
      'year',
      'publisher',
    ])
  })
})

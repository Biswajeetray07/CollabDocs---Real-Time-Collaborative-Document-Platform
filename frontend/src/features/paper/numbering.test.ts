import { describe, expect, it } from 'vitest'
import { letter, roman } from './formats'
import { labelBlocks, withLabels } from './numbering'
import type { PaperFormat } from './types'

const heading = (level: number, text: string) => ({ type: 'heading', level, text })
const caption = (text: string) => ({ type: 'tableCaption', level: 0, text })

const labels = (format: PaperFormat, ...blocks: ReturnType<typeof heading>[]) =>
  labelBlocks(blocks, format).map((label) => label?.text ?? '')

const paper = [
  heading(1, 'Abstract'),
  heading(1, 'Introduction'),
  heading(1, 'Method'),
  heading(2, 'Data'),
  heading(3, 'Cleaning'),
  heading(3, 'Sampling'),
  heading(2, 'Model'),
  heading(1, 'Results'),
  heading(2, 'Speed'),
  heading(1, 'References'),
]

describe('section numbers', () => {
  it('follow the format', () => {
    expect(labels('IEEE', ...paper)).toEqual(['', 'I.', 'II.', 'A.', '1)', '2)', 'B.', 'III.', 'A.', ''])
    const decimal = ['', '1', '2', '2.1', '2.1.1', '2.1.2', '2.2', '3', '3.1', '']
    expect(labels('ACM', ...paper)).toEqual(decimal)
    // Springer numbers two levels only.
    expect(labels('LNCS', ...paper)).toEqual(['', '1', '2', '2.1', '', '', '2.2', '3', '3.1', ''])
    expect(labels('APA', ...paper).join('')).toBe('')
    expect(labels('MLA', ...paper).join('')).toBe('')
  })

  it('start at 1 whatever heading level the sections use', () => {
    expect(labels('ACM', heading(2, 'One'), heading(3, 'Inside'), heading(2, 'Two'))).toEqual([
      '1',
      '1.1',
      '2',
    ])
    expect(labels('ACM', heading(1, 'One'), heading(3, 'Deep'), heading(2, 'Next'))).toEqual([
      '1',
      '1.1',
      '1.2',
    ])
  })

  it('skip empty headings and everything under an unnumbered one', () => {
    expect(
      labels('ACM', heading(1, 'One'), heading(1, ' '), heading(1, 'ACKNOWLEDGMENTS'), heading(2, 'Funding'), heading(1, 'Two')),
    ).toEqual(['1', '', '', '', '2'])
  })
})

describe('table numbers', () => {
  it('follow the format', () => {
    const tables = [caption('Speed'), caption('')]
    expect(labelBlocks(tables, 'IEEE')).toEqual([
      { text: 'TABLE I', ownLine: true },
      { text: 'TABLE II', ownLine: true },
    ])
    expect(labelBlocks(tables, 'ACM')[1]).toEqual({ text: 'Table 2:', ownLine: false })
    expect(labelBlocks(tables, 'APA')[0]).toEqual({ text: 'Table 1', ownLine: true })
  })
})

describe('equation numbers', () => {
  const equation = (latex: string) => ({ type: 'equation', attrs: { latex } })

  it('count through the paper in every format', () => {
    const block = { type: 'equation', level: 0, text: '' }
    for (const format of ['IEEE', 'ACM', 'LNCS', 'APA', 'MLA'] as const) {
      expect(labels(format, block, heading(1, 'Method'), block).filter((_, i) => i !== 1)).toEqual([
        '(1)',
        '(2)',
      ])
    }
  })

  it('are kept beside the equation', () => {
    const doc = { type: 'doc', content: [equation('a'), equation('b')] }
    expect(withLabels(doc, 'APA').content?.map(({ attrs }) => attrs)).toEqual([
      { latex: 'a', label: '(1)' },
      { latex: 'b', label: '(2)' },
    ])
  })
})

describe('withLabels', () => {
  it('writes them into a copy of the text', () => {
    const text = (value: string) => ({ type: 'text', text: value })
    const doc = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 1 }, content: [text('Results')] },
        { type: 'tableCaption', content: [text('Speed')] },
        { type: 'paragraph', content: [text('Fast.')] },
      ],
    }
    expect(withLabels(doc, 'IEEE').content).toEqual([
      { type: 'heading', attrs: { level: 1 }, content: [text('I. '), text('Results')] },
      { type: 'tableCaption', content: [text('TABLE I'), { type: 'hardBreak' }, text('Speed')] },
      { type: 'paragraph', content: [text('Fast.')] },
    ])
    expect(doc.content[0].content).toHaveLength(1)
  })
})

describe('roman and letter', () => {
  it('count', () => {
    expect([1, 4, 9, 14, 40, 99].map(roman)).toEqual(['I', 'IV', 'IX', 'XIV', 'XL', 'XCIX'])
    expect([1, 26, 27, 52, 53].map(letter)).toEqual(['A', 'Z', 'AA', 'AZ', 'BA'])
  })
})

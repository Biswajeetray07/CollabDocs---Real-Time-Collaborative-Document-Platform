import type { JSONContent } from '@tiptap/react'
import { describe, expect, it } from 'vitest'
import { structureText, type StructurePart } from './structure'

const text = (value: string): JSONContent => ({ type: 'text', text: value })
const paragraph = (value: string): JSONContent => ({
  type: 'paragraph',
  ...(value && { content: [text(value)] }),
})
const heading = (value: string, level = 1): JSONContent => ({
  type: 'heading',
  attrs: { level },
  content: [text(value)],
})
const part = (
  block: number,
  kind: StructurePart['kind'],
  more: Partial<StructurePart> = {},
): StructurePart => ({ block, kind, starts: '', level: 1, newHeading: '', ...more })

/** Every block is numbered, and the changes are made as the editor makes them. */
function structure(blocks: JSONContent[], parts: StructurePart[], remove: number[] = []) {
  const places = blocks.map((_block, index) => index)
  const found = structureText(blocks, places, { parts, remove })
  const result = [...blocks]
  for (const { from, to, nodes } of [...found.changes].reverse()) {
    result.splice(from, to - from, ...nodes)
  }
  return { ...found, result }
}

describe('the structure of pasted text', () => {
  it('joins the lines a PDF broke, and the words split over them', () => {
    const blocks = [
      '3.1 Encoder and',
      'Decoder Stacks',
      'We use self-attention in the trans-',
      'lation model, and each self-',
      'attention layer has',
      '7',
      'eight heads.',
    ].map(paragraph)
    const { result, takenOut } = structure(
      blocks,
      [part(1, 'heading', { level: 2 }), part(3, 'paragraph')],
      [6],
    )
    expect(result).toEqual([
      heading('Encoder and Decoder Stacks', 2),
      paragraph(
        'We use self-attention in the translation model, and each self-attention layer has eight heads.',
      ),
    ])
    expect(takenOut).toEqual(['7'])
  })

  it('takes one long paragraph apart', () => {
    const blocks = [
      paragraph('My Paper Ann Lee Abstract—We tried it. 1 Introduction It is hard. Then we stop.'),
    ]
    const { result, takenOut, outline } = structure(blocks, [
      part(1, 'details'),
      part(1, 'heading', { starts: 'Abstract—' }),
      part(1, 'paragraph', { starts: 'We tried' }),
      part(1, 'heading', { starts: '1 Introduction' }),
      part(1, 'paragraph', { starts: 'It is' }),
      part(1, 'paragraph', { starts: 'Then we', newHeading: 'Conclusion' }),
    ])
    expect(result).toEqual([
      heading('Abstract'),
      paragraph('We tried it.'),
      heading('Introduction'),
      paragraph('It is hard.'),
      heading('Conclusion'),
      paragraph('Then we stop.'),
    ])
    expect(takenOut).toEqual(['My Paper Ann Lee'])
    expect(outline.map(({ isNew }) => isNew)).toEqual([false, false, true])
  })

  it('keeps long paragraphs apart, with their formatting', () => {
    const long = { type: 'paragraph', content: [{ ...text('a'.repeat(201)), marks: [{ type: 'bold' }] }] }
    const blocks = [paragraph('1 Method'), long, paragraph('Short one.')]
    const { result, changes } = structure(blocks, [part(1, 'heading'), part(2, 'paragraph')])
    expect(result).toEqual([heading('Method'), long, paragraph('Short one.')])
    // Only the heading: comments on the rest stay where they are.
    expect(changes).toEqual([{ from: 0, to: 1, nodes: [heading('Method')] }])
  })

  it('makes one list of neighbouring items', () => {
    const blocks = ['• One', 'and more', '• Two'].map(paragraph)
    const { result } = structure(blocks, [part(1, 'bullet'), part(3, 'bullet')])
    const item = (value: string) => ({ type: 'listItem', content: [paragraph(value)] })
    expect(result).toEqual([{ type: 'bulletList', content: [item('One and more'), item('Two')] }])
  })

  it('leaves tables, unmentioned headings and what comes first alone', () => {
    const table = { type: 'table', content: [] }
    const blocks = [paragraph('Before'), paragraph('Line one'), table, heading('Results'), paragraph('x = 1')]
    const { result, changes, toCheck } = structure(blocks, [part(2, 'paragraph'), part(5, 'check')])
    expect(result).toEqual(blocks)
    expect(changes).toEqual([])
    expect(toCheck).toEqual(['x = 1'])
  })

  it('removes ready-made headings before the text, but nothing for an empty line', () => {
    const blocks = [heading('Abstract'), paragraph(''), heading('Method'), paragraph('We did it.')]
    const { result, changes } = structure(blocks, [part(3, 'heading'), part(4, 'paragraph')], [1])
    expect(result).toEqual([heading('Method'), paragraph('We did it.')])
    expect(changes).toHaveLength(1)
    expect(structure(blocks, [part(1, 'heading'), part(3, 'heading')]).changes).toEqual([])
  })

  it('keeps citations and formulas inside the text', () => {
    const math = { type: 'math', attrs: { latex: 'd_k' } }
    const blocks = [
      { type: 'paragraph', content: [text('Results We scale by '), math, text(' here')] },
      paragraph('and there.'),
    ]
    const { result } = structure(blocks, [
      part(1, 'heading'),
      part(1, 'paragraph', { starts: 'We scale' }),
    ])
    expect(result).toEqual([
      heading('Results'),
      { type: 'paragraph', content: [text('We scale by '), math, text(' here and there.')] },
    ])
  })
})

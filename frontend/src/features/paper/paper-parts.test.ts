import { describe, expect, it } from 'vitest'
import { joinNames, splitPaper, surname, withoutIntroductionHeading } from './paper-parts'

const text = (value: string) => (value ? [{ type: 'text', text: value }] : [])
const heading = (value: string) => ({
  type: 'heading',
  attrs: { level: 1 },
  content: text(value),
})
const paragraph = (value: string) => ({ type: 'paragraph', content: text(value) })

describe('splitPaper', () => {
  it('takes out the abstract and the references, and leaves out empty lines', () => {
    const intro = [heading('Introduction'), paragraph('Why.')]
    const references = [heading('References'), paragraph('[1] A book.')]
    const content = [
      heading('Abstract'),
      paragraph('Short.'),
      paragraph(''),
      ...intro,
      paragraph(' '),
      ...references,
    ]
    expect(splitPaper({ type: 'doc', content })).toEqual({
      abstract: [paragraph('Short.')],
      body: intro,
      references,
    })
  })

  it('keeps a paper without them whole', () => {
    const content = [paragraph('Only text.')]
    expect(splitPaper({ type: 'doc', content })).toEqual({
      abstract: [],
      body: content,
      references: [],
    })
  })
})

describe('withoutIntroductionHeading', () => {
  it('drops only a heading that starts the text', () => {
    expect(withoutIntroductionHeading([heading('Introduction'), paragraph('Why.')])).toEqual([
      paragraph('Why.'),
    ])
    const later = [heading('Method'), heading('Introduction')]
    expect(withoutIntroductionHeading(later)).toEqual(later)
    expect(withoutIntroductionHeading([])).toEqual([])
  })
})

describe('names', () => {
  it('are joined as the format does', () => {
    expect(joinNames(['A'])).toBe('A')
    expect(joinNames(['A', 'B'])).toBe('A and B')
    expect(joinNames(['A', 'B', 'C'])).toBe('A, B and C')
    expect(joinNames(['A', 'B', 'C'], true)).toBe('A, B, and C')
    expect(surname(' Asha  Sharma ')).toBe('Sharma')
  })
})

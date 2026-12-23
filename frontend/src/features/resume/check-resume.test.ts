import type { JSONContent } from '@tiptap/react'
import { describe, expect, it } from 'vitest'
import { checkResume } from './check-resume'
import type { ResumeDetails } from './types'

const line = (text = ''): JSONContent => ({
  type: 'paragraph',
  ...(text && { content: [{ type: 'text', text }] }),
})
const heading = (text: string): JSONContent => ({
  ...line(text),
  type: 'heading',
  attrs: { level: 1 },
})
const entry = (title: string, attrs = {}): JSONContent => ({
  ...line(title),
  type: 'resumeEntry',
  attrs: { organisation: '', place: '', dates: '', ...attrs },
})
const bullets = (...texts: string[]): JSONContent => ({
  type: 'bulletList',
  content: texts.map((text) => ({ type: 'listItem', content: [line(text)] })),
})

const details: ResumeDetails = {
  fullName: 'Asha Rao',
  headline: '',
  email: 'asha@example.com',
  phone: '+91 98765 43210',
  city: '',
  links: ['https://github.com/asha'],
  design: 'CLASSIC',
  style: {},
  paperSize: 'A4',
}
const job = entry('Engineer', { organisation: 'Acme', dates: '2022 – 2024' })

/** The issues of these blocks, as "block: text". */
const check = (blocks: JSONContent[], pages = 1, change: Partial<ResumeDetails> = {}) =>
  checkResume({ type: 'doc', content: blocks }, { ...details, ...change }, pages).map(
    ({ text, block }) => `${block}: ${text}`,
  )

describe('checking a resume', () => {
  it('finds nothing in a good one', () => {
    expect(
      check([
        ...[heading('Summary'), line('Backend engineer with 4 years of Node.js.')],
        ...[heading('Experience'), job, bullets('Cut response times by 40%')],
        ...[heading('Projects'), entry('Chat app'), bullets('Built it in React')],
      ]),
    ).toEqual([])
  })

  it('misses the name, the ways to reach you and a second page', () => {
    const empty = { fullName: '', email: '', phone: '', links: [] }
    expect(check([line('Hello')], 2, empty)).toEqual([
      'null: No name',
      'null: No email address',
      'null: No phone number',
      'null: No links, such as LinkedIn or GitHub',
      expect.stringMatching(/^null: 2 pages/),
    ])
  })

  it('finds what an entry lacks, but not in one that is still blank', () => {
    expect(
      check([heading('Experience'), entry('Engineer'), entry('', { organisation: 'Acme', dates: '[when?]' })]),
    ).toEqual([
      '1: An entry without a company, school or organisation',
      '1: An entry without dates',
      expect.stringMatching(/^1: A job without bullets/),
      '2: An entry without a title',
      expect.stringMatching(/^2: A job without bullets/),
      '2: A note in brackets to fill in',
    ])
    expect(check([heading('Experience'), entry(''), bullets('')])).toEqual([
      '0: Nothing is written in this section, so it is not printed',
    ])
  })

  it('finds bullets that are long, weak, too many or without any number', () => {
    const issues = check([
      ...[heading('Experience'), job],
      bullets('Responsible for the API', 'I built it', 'Built '.repeat(40), 'a', 'b', 'c', 'd'),
    ])
    expect(issues).toEqual([
      '1: 7 bullets: keep the best 6 or fewer',
      expect.stringMatching(/^2: A weak start/),
      expect.stringMatching(/^2: Bullets leave out/),
      expect.stringMatching(/^2: A bullet of 239 characters/),
      expect.stringMatching(/^null: No bullet has a number/),
    ])
  })

  it('finds a long summary and what the assistant left to fill in', () => {
    expect(check([heading('Summary'), line('word '.repeat(90))])).toEqual([
      expect.stringMatching(/^0: The summary has 90 words/),
    ])
    expect(
      check([heading('Experience'), job, bullets('Served [how many users?] in 2 countries')]),
    ).toEqual(['2: A note in brackets to fill in'])
  })
})

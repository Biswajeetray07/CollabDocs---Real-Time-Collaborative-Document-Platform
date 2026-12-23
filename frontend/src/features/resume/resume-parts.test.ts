import type { JSONContent } from '@tiptap/react'
import { Packer } from 'docx'
import { describe, expect, it } from 'vitest'
import { describeLength, lookOf } from './designs'
import { contactsOf, printedBlocks, splitName } from './resume-parts'
import type { ResumeDetails, ResumeStyle } from './types'
import { resumeDocument } from './word'

const line = (text = ''): JSONContent => ({
  type: 'paragraph',
  ...(text && { content: [{ type: 'text', text }] }),
})
const heading = (text: string, level = 1): JSONContent => ({
  ...line(text),
  type: 'heading',
  attrs: { level },
})
const entry = (title: string, attrs = {}): JSONContent => ({
  ...line(title),
  type: 'resumeEntry',
  attrs: { organisation: '', place: '', dates: '', ...attrs },
})
const item = (...content: JSONContent[]): JSONContent => ({ type: 'listItem', content })
const bullets = (...content: JSONContent[]): JSONContent => ({ type: 'bulletList', content })
const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content })

const details: ResumeDetails = {
  fullName: 'Asha Devi Rao',
  headline: 'Backend engineer',
  email: 'asha@example.com',
  phone: '+91 98765 43210',
  city: '',
  links: ['https://github.com/asha/'],
  design: 'CLASSIC',
  style: {},
  paperSize: 'A4',
}

describe('what a resume prints', () => {
  it('lists the ways to reach someone, without empty ones', () => {
    expect(contactsOf(details)).toEqual([
      { text: 'asha@example.com', url: 'mailto:asha@example.com' },
      { text: '+91 98765 43210' },
      { text: 'github.com/asha', url: 'https://github.com/asha/' },
    ])
  })

  it('knows the last name', () => {
    expect(splitName('Asha Devi Rao')).toEqual(['Asha Devi ', 'Rao'])
    expect(splitName('Asha')).toEqual(['', 'Asha'])
    expect(splitName('')).toEqual(['', ''])
  })

  it('leaves out what is still empty', () => {
    const job = entry('', { organisation: 'Acme' })
    const written = bullets(item(line('Built it')), item(line()), item(line(), bullets(item(line('Deep')))))
    expect(
      printedBlocks(
        doc(
          ...[heading('Summary'), line(), heading('Experience'), job, written],
          ...[entry(''), bullets(item(line())), line(' '), heading('Projects'), heading('Open', 2)],
        ),
      ),
    ).toEqual([
      heading('Experience'),
      job,
      bullets(item(line('Built it')), item(line(), bullets(item(line('Deep'))))),
    ])
  })

  it('keeps a section that only has smaller headings with text', () => {
    const blocks = [heading('Skills'), heading('Languages', 2), line('Python')]
    expect(printedBlocks(doc(...blocks))).toEqual(blocks)
  })

  it('says whether it has a good length', () => {
    expect(describeLength(1, 'CLASSIC')).toBe('Fits on 1 page')
    expect(describeLength(2, 'CLASSIC')).toContain('Compact')
    expect(describeLength(2, 'COMPACT')).not.toContain('Compact')
  })

  it('looks as its design, except for what was changed', () => {
    expect(lookOf({ design: 'MODERN', style: {} })).toMatchObject({
      font: { label: 'Source Sans' },
      size: 10,
      accent: '#dc3522',
      margins: [42.5, 56.7],
      lineHeight: 1,
      gap: 1,
    })
    const style: ResumeStyle = { font: 'GEORGIA', size: 9.5, margins: 'WIDE' }
    expect(lookOf({ design: 'MODERN', style })).toMatchObject({
      font: { label: 'Georgia' },
      size: 9.5,
      accent: '#dc3522',
      margins: [72, 72],
    })
  })
})

describe('a resume in Word', () => {
  const full = doc(
    heading('Experience'),
    entry('Engineer', { organisation: 'Acme', place: 'Pune', dates: '2022 – 2024' }),
    bullets(item(line('Built it'))),
    entry('', { dates: '2021' }),
    heading('Skills'),
    line('Python'),
  )

  it.each(['CLASSIC', 'MODERN', 'COMPACT'] as const)('can be written in %s', async (design) => {
    const file = await Packer.toBase64String(resumeDocument('CV', { ...details, design }, full))
    expect(file.length).toBeGreaterThan(1000)
  })

  it('can be written with everything about its design changed', async () => {
    const style: ResumeStyle = {
      accent: '#1d4ed8',
      font: 'GARAMOND',
      size: 10.5,
      spacing: 'ROOMY',
      margins: 'NARROW',
    }
    const file = await Packer.toBase64String(resumeDocument('CV', { ...details, style }, full))
    expect(file.length).toBeGreaterThan(1000)
  })

  it('can be written with nothing in it, on US Letter', async () => {
    const empty: ResumeDetails = {
      ...{ ...details, fullName: '', headline: '', email: '', phone: '', links: [] },
      paperSize: 'LETTER',
    }
    const file = await Packer.toBase64String(resumeDocument('', empty, doc(line())))
    expect(file.length).toBeGreaterThan(1000)
  })
})

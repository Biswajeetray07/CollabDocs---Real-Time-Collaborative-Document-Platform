import type { JSONContent } from '@tiptap/react'
import { describe, expect, it } from 'vitest'
import { toMarkdown } from './markdown'

const text = (value: string, ...marks: (string | { type: string; attrs: Record<string, string> })[]) => ({
  type: 'text',
  text: value,
  marks: marks.map((mark) => (typeof mark === 'string' ? { type: mark } : mark)),
})
const link = (href: string) => ({ type: 'link', attrs: { href } })
const paragraph = (...content: JSONContent[]) => ({ type: 'paragraph', content })
const item = (...content: JSONContent[]) => ({ type: 'listItem', content })

/** The Markdown of these blocks, without the title. */
const markdown = (...content: JSONContent[]) =>
  toMarkdown('T', { type: 'doc', content }).replace('# T\n\n', '').trimEnd()

describe('toMarkdown', () => {
  it('starts with the title and leaves empty paragraphs out', () => {
    const doc = { type: 'doc', content: [paragraph(text('One')), paragraph(), paragraph(text('Two'))] }
    expect(toMarkdown('My post', doc)).toBe('# My post\n\nOne\n\nTwo\n')
    expect(toMarkdown('My post', { type: 'doc' })).toBe('# My post\n')
  })

  it('nests formatting and keeps spaces outside it', () => {
    expect(
      markdown(
        paragraph(
          text('See '),
          text('the ', 'bold'),
          text('docs', 'bold', link('https://a.dev/x')),
          text(' and '),
          text('run`it', 'code'),
        ),
      ),
    ).toBe('See **the** [**docs**](https://a.dev/x) and ``run`it``')
  })

  it('keeps typed characters as text', () => {
    expect(markdown(paragraph(text('2 * 3 * 4 and [x]')))).toBe('2 \\* 3 \\* 4 and \\[x\\]')
    expect(markdown(paragraph(text('# not a heading')))).toBe('\\# not a heading')
    expect(markdown(paragraph(text('2026. A year')))).toBe('2026\\. A year')
  })

  it('writes lists, inner lists and checklists', () => {
    expect(
      markdown({
        type: 'orderedList',
        attrs: { start: 1 },
        content: [
          item(paragraph(text('A')), { type: 'bulletList', content: [item(paragraph(text('A1')))] }),
          item(paragraph(text('B'))),
        ],
      }),
    ).toBe('1. A\n   - A1\n2. B')
    expect(
      markdown({
        type: 'taskList',
        content: [
          { type: 'taskItem', attrs: { checked: true }, content: [paragraph(text('Done'))] },
          { type: 'taskItem', attrs: { checked: false }, content: [paragraph(text('Next'))] },
        ],
      }),
    ).toBe('- [x] Done\n- [ ] Next')
  })

  it('writes code, quotes and tables', () => {
    expect(
      markdown({ type: 'codeBlock', attrs: { language: 'ts' }, content: [text('a*b\n\nc')] }),
    ).toBe('```ts\na*b\n\nc\n```')
    expect(
      markdown({ type: 'blockquote', content: [paragraph(text('One')), paragraph(text('Two'))] }),
    ).toBe('> One\n>\n> Two')

    const row = (type: string, ...cells: string[]) => ({
      type: 'tableRow',
      content: cells.map((cell) => ({ type, content: [paragraph(text(cell))] })),
    })
    expect(
      markdown({
        type: 'table',
        content: [row('tableHeader', 'Name', 'Use'), row('tableCell', 'a|b', 'Both')],
      }),
    ).toBe('| Name | Use |\n| --- | --- |\n| a\\|b | Both |')
  })
})

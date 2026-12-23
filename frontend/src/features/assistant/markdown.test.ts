import { describe, expect, it } from 'vitest'
import { markdownToHtml, parseInline, parseMarkdown } from './markdown'

const tex = String.raw

describe('formulas the assistant writes', () => {
  it('stand inside a sentence', () => {
    expect(parseInline('With $x_i * y_i$, or $n$.')).toEqual([
      { kind: 'text', text: 'With ' },
      { kind: 'math', text: 'x_i * y_i' },
      { kind: 'text', text: ', or ' },
      { kind: 'math', text: 'n' },
      { kind: 'text', text: '.' },
    ])
  })

  it('are not prices or code', () => {
    for (const text of ['It costs $5 and $10.', 'From $5-$10', 'US$5 or US$6']) {
      expect(parseInline(text)).toEqual([{ kind: 'text', text }])
    }
    expect(parseInline('`$x$`')).toEqual([{ kind: 'code', text: '$x$' }])
  })

  it('stand on their own lines', () => {
    const equation = { type: 'math', latex: tex`\frac{a}{b}` }
    expect(parseMarkdown(tex`$$\frac{a}{b}$$`)).toEqual([equation])
    expect(parseMarkdown('So:\n$$\n\\frac{a}{b}\n$$\nDone.').map(({ type }) => type)).toEqual([
      'paragraph',
      'math',
      'paragraph',
    ])
    // Still being written.
    expect(parseMarkdown('$$\n\\frac{a')[0].type).toBe('paragraph')
  })

  it('become nodes of the editor', () => {
    expect(markdownToHtml('If $a < b$')).toBe(
      'If <span data-math="a &lt; b">$a &lt; b$</span>',
    )
    expect(markdownToHtml('$$\na < b\n$$')).toBe(
      '<div data-equation="a &lt; b">$$a &lt; b$$</div>',
    )
  })
})

describe('entries the assistant writes', () => {
  const job = '### Engineer | R&D | Pune | 2022 – 2024\n- Built it'
  const bullets = '<ul><li><p>Built it</p></li></ul>'

  it('are entries in a resume, with the organisation, place and dates beside the title', () => {
    expect(markdownToHtml(job, { entries: true })).toBe(
      '<div data-type="resumeEntry" data-organisation="R&amp;D" data-place="Pune" ' +
        `data-dates="2022 – 2024"><div class="entry-title">Engineer</div></div>${bullets}`,
    )
    // A section of the resume stays a heading.
    expect(markdownToHtml('# Awards', { entries: true })).toBe('<h1>Awards</h1>')
  })

  it('are headings in other documents', () => {
    expect(markdownToHtml(job)).toBe(`<h3>Engineer | R&amp;D | Pune | 2022 – 2024</h3>${bullets}`)
  })
})

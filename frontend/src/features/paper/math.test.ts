import { describe, expect, it } from 'vitest'
import { hasMath, mathText, tidyLatex } from './math'

const tex = String.raw

describe('tidyLatex', () => {
  it('takes off what stands around a formula', () => {
    for (const copied of ['$x^2$', '$$ x^2 $$', tex`\[x^2\]`, tex`\( x^2 \)`, ' x^2 ']) {
      expect(tidyLatex(copied, true)).toBe('x^2')
    }
    expect(tidyLatex('\\begin{equation}\n  x^2 \\label{eq:one}\n\\end{equation}', true)).toBe('x^2')
  })

  it('takes out comments but keeps percent signs', () => {
    expect(tidyLatex('x = 5\\% % the share\n+ y', true)).toBe('x = 5\\%\n+ y')
  })

  it('keeps several lines together', () => {
    const lines = tex`a &= b \\ c &= d`
    expect(tidyLatex(lines, true)).toBe(`\\begin{aligned}\n${lines}\n\\end{aligned}`)
    expect(tidyLatex(`\\begin{align*}\n${lines}\n\\end{align*}`, true)).toBe(
      `\\begin{aligned}\n${lines}\n\\end{aligned}`,
    )
    const matrix = tex`\begin{pmatrix} a \\ b \end{pmatrix}`
    expect(tidyLatex(matrix, true)).toBe(matrix)
  })

  it('puts a formula in a sentence on one line', () => {
    expect(tidyLatex('a\n  + b', false)).toBe('a + b')
  })

  it('leaves what it made as it is', () => {
    const once = tidyLatex(tex`a &= b \\ c &= d`, true)
    expect(tidyLatex(once, true)).toBe(once)
  })
})

describe('formulas in text', () => {
  it('are written between dollar signs', () => {
    expect(mathText({ latex: 'x', isBlock: false })).toBe('$x$')
    expect(mathText({ latex: 'x', isBlock: true })).toBe('$$\nx\n$$')
  })

  it('are found at any depth', () => {
    const paragraph = { type: 'paragraph', content: [{ type: 'math', attrs: { latex: 'x' } }] }
    expect(hasMath({ type: 'doc', content: [{ type: 'blockquote', content: [paragraph] }] })).toBe(true)
    expect(hasMath({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe(false)
  })
})

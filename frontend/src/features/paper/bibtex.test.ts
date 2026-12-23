import { describe, expect, it } from 'vitest'
import { toBibtex } from './bibtex'
import { bibText, latexText, latexUrl } from './latex-text'
import type { PaperSource } from './types'

const tex = String.raw

const source = (id: string, fields: Partial<PaperSource>): PaperSource => ({
  id,
  type: 'ARTICLE',
  title: '',
  authors: [],
  year: '',
  container: '',
  volume: '',
  issue: '',
  pages: '',
  publisher: '',
  edition: '',
  doi: '',
  url: '',
  accessed: '',
  ...fields,
})

const lecun = source('lecun2015deep', {
  title: 'Deep learning',
  authors: ['LeCun, Yann', 'Bengio, Yoshua'],
  year: '2015',
  container: 'Nature',
  volume: '521',
  issue: '7553',
  pages: '436-444',
  doi: '10.1038/nature14539',
})
const page = source('mozilla2024using', {
  type: 'WEBSITE',
  title: 'Using the Fetch API',
  authors: ['Mozilla Foundation'],
  year: '2024',
  container: 'MDN Web Docs',
  url: 'https://developer.mozilla.org/fetch_api',
  accessed: '2024-10-25',
})

describe('text for LaTeX', () => {
  it('has no characters left that LaTeX reads as commands', () => {
    expect(latexText('50% of R&D costs $5 #1 a_b {x}')).toBe(
      tex`50\% of R\&D costs \$5 \#1 a\_b \textbraceleft{}x\textbraceright{}`,
    )
    expect(latexText(tex`C:\temp ~ ^ [1]`)).toBe(
      tex`C:\textbackslash{}temp \textasciitilde{} \textasciicircum{} {[}1{]}`,
    )
  })

  it('keeps what LaTeX would join, and writes symbols as formulas', () => {
    expect(latexText('--help')).toBe('-{}-help')
    expect(latexText('α ≤ 0.05')).toBe(tex`\ensuremath{\alpha} \ensuremath{\leq} 0.05`)
    expect(latexText('H₂O, 10⁻³')).toBe(
      tex`H\textsubscript{2}O, 10\textsuperscript{\ensuremath{-}3}`,
    )
    expect(latexText('Café “ok” – yes')).toBe('Café “ok” – yes')
  })

  it('writes accents as commands for BibTeX', () => {
    expect(bibText('Émile Łukasz')).toBe(tex`{\'{E}}mile {\L}ukasz`)
    expect(bibText('Dvořák')).toBe(tex`Dvo{\v{r}}{\'{a}}k`)
    expect(bibText('50% 深')).toBe(tex`50\% 深`)
  })

  it('keeps addresses whole', () => {
    expect(latexUrl('https://a.org/b_c?d=1&e=50%25#top')).toBe(
      tex`https://a.org/b_c?d=1\&e=50\%25\#top`,
    )
  })
})

describe('toBibtex', () => {
  it('writes an article', () => {
    expect(toBibtex([lecun], 'ACM')).toBe(
      [
        '@article{lecun2015deep,',
        '  author = {LeCun, Yann and Bengio, Yoshua},',
        '  title = {{Deep learning}},',
        '  year = {2015},',
        '  journal = {Nature},',
        '  volume = {521},',
        '  number = {7553},',
        '  pages = {436--444},',
        '  doi = {10.1038/nature14539},',
        '}',
        '',
      ].join('\n'),
    )
  })

  it('puts the DOI in a note for IEEE, whose style has no field for it', () => {
    expect(toBibtex([lecun], 'IEEE')).toContain(
      tex`note = {{doi}: \href{https://doi.org/10.1038/nature14539}{10.1038/nature14539}}`,
    )
  })

  it('writes a web page as each style reads it', () => {
    const ieee = toBibtex([page], 'IEEE')
    expect(ieee).toContain('@online{')
    expect(ieee).toContain('author = {{Mozilla Foundation}}')
    expect(ieee).toContain('howpublished = {MDN Web Docs}')
    expect(ieee).toContain('note = {Accessed: Oct. 25, 2024}')
    expect(ieee).toContain('url = {https://developer.mozilla.org/fetch_api}')
    expect(toBibtex([page], 'ACM')).toContain('lastaccessed = {October 25, 2024}')
    expect(toBibtex([page], 'LNCS')).toContain('note = {last accessed 2024/10/25}')
    expect(toBibtex([page], 'APA')).toContain('eprint = {MDN Web Docs}')
    expect(toBibtex([page], 'APA')).not.toContain('2024-10-25')
    expect(toBibtex([page], 'MLA')).toContain('journaltitle = {MDN Web Docs}')
    expect(toBibtex([page], 'MLA')).toContain('urldate = {2024-10-25}')
  })

  it('numbers editions as each style needs them', () => {
    const book = source('book', { type: 'BOOK', title: 'Testing', edition: '2' })
    expect(toBibtex([book], 'LNCS')).toContain('edition = {2nd}')
    expect(toBibtex([book], 'APA')).toContain('edition = {2}')
  })
})

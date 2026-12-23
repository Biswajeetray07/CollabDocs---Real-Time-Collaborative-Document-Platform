import type { JSONContent } from '@tiptap/react'
import { describe, expect, it } from 'vitest'
import { citePaper, withCitations } from './citations'
import { writeCites } from './cites'
import { textOf } from './numbering'
import type { PaperFormat, PaperSource } from './types'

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

const lecun = source('lecun', {
  title: 'Deep learning',
  authors: ['LeCun, Yann', 'Bengio, Yoshua', 'Hinton, Geoffrey'],
  year: '2015',
  container: 'Nature',
  volume: '521',
  issue: '7553',
  pages: '436-444',
  doi: '10.1038/nature14539',
})
const he = source('he', {
  type: 'CONFERENCE',
  title: 'Deep Residual Learning for Image Recognition',
  authors: ['He, Kaiming', 'Zhang, Xiangyu', 'Ren, Shaoqing', 'Sun, Jian'],
  year: '2016',
  container: 'Proceedings of CVPR',
  pages: '770-778',
  publisher: 'IEEE',
  doi: '10.1109/CVPR.2016.90',
})
const book = source('book', {
  type: 'BOOK',
  title: 'The Art of Testing',
  authors: ['Myers, Glenford J.', 'Sandler, Corey'],
  year: '2004',
  publisher: 'Wiley',
  edition: '2',
})
const page = source('page', {
  type: 'WEBSITE',
  title: 'Using the Fetch API',
  authors: ['Mozilla'],
  year: '2024',
  container: 'MDN Web Docs',
  url: 'https://developer.mozilla.org/fetch',
  accessed: '2024-10-25',
})

const plain = (text: JSONContent[]) => text.map(textOf).join('')

function listOf(format: PaperFormat, ...sources: PaperSource[]): string[] {
  const { references } = citePaper(sources.map(({ id }) => id), { format, sources })
  return references.map(({ label, text }) => [label, plain(text)].filter(Boolean).join(' '))
}

describe('the list of references', () => {
  it('is numbered as cited in IEEE', () => {
    expect(listOf('IEEE', lecun, he, book, page)).toEqual([
      '[1] Y. LeCun, Y. Bengio, and G. Hinton, “Deep learning,” Nature, vol. 521, no. 7553, pp. 436–444, 2015, doi: 10.1038/nature14539.',
      '[2] K. He, X. Zhang, S. Ren, and J. Sun, “Deep Residual Learning for Image Recognition,” in Proceedings of CVPR. IEEE, 2016, pp. 770–778, doi: 10.1109/CVPR.2016.90.',
      '[3] G. J. Myers and C. Sandler, The Art of Testing, 2nd ed. Wiley, 2004.',
      '[4] Mozilla. “Using the Fetch API.” MDN Web Docs. Accessed: Oct. 25, 2024. [Online]. Available: https://developer.mozilla.org/fetch',
    ])
  })

  it('is alphabetical in ACM', () => {
    expect(listOf('ACM', lecun, he, book, page)).toEqual([
      '[1] Kaiming He, Xiangyu Zhang, Shaoqing Ren, and Jian Sun. 2016. Deep Residual Learning for Image Recognition. In Proceedings of CVPR. IEEE, 770–778. https://doi.org/10.1109/CVPR.2016.90',
      '[2] Yann LeCun, Yoshua Bengio, and Geoffrey Hinton. 2015. Deep learning. Nature 521, 7553 (2015), 436–444. https://doi.org/10.1038/nature14539',
      '[3] Mozilla. 2024. Using the Fetch API. MDN Web Docs. Retrieved October 25, 2024 from https://developer.mozilla.org/fetch',
      '[4] Glenford J. Myers and Corey Sandler. 2004. The Art of Testing (2nd ed.). Wiley.',
    ])
  })

  it('is alphabetical in LNCS', () => {
    expect(listOf('LNCS', lecun, he, book, page)).toEqual([
      '1. He, K., Zhang, X., Ren, S., Sun, J.: Deep Residual Learning for Image Recognition. In: Proceedings of CVPR. pp. 770–778. IEEE (2016). https://doi.org/10.1109/CVPR.2016.90',
      '2. LeCun, Y., Bengio, Y., Hinton, G.: Deep learning. Nature 521(7553), 436–444 (2015). https://doi.org/10.1038/nature14539',
      '3. Mozilla: Using the Fetch API. MDN Web Docs (2024), https://developer.mozilla.org/fetch, last accessed 2024/10/25',
      '4. Myers, G.J., Sandler, C.: The Art of Testing. Wiley, 2nd edn. (2004)',
    ])
  })

  it('goes by name in APA', () => {
    expect(listOf('APA', lecun, he, book, page)).toEqual([
      'He, K., Zhang, X., Ren, S., & Sun, J. (2016). Deep Residual Learning for Image Recognition. In Proceedings of CVPR (pp. 770–778). IEEE. https://doi.org/10.1109/CVPR.2016.90',
      'LeCun, Y., Bengio, Y., & Hinton, G. (2015). Deep learning. Nature, 521(7553), 436–444. https://doi.org/10.1038/nature14539',
      'Mozilla. (2024). Using the Fetch API. MDN Web Docs. https://developer.mozilla.org/fetch',
      'Myers, G. J., & Sandler, C. (2004). The Art of Testing (2nd ed.). Wiley.',
    ])
  })

  it('goes by name in MLA', () => {
    expect(listOf('MLA', lecun, he, book, page)).toEqual([
      'He, Kaiming, et al. “Deep Residual Learning for Image Recognition.” Proceedings of CVPR, IEEE, 2016, pp. 770-778, https://doi.org/10.1109/CVPR.2016.90.',
      'LeCun, Yann, et al. “Deep learning.” Nature, vol. 521, no. 7553, 2015, pp. 436-444, https://doi.org/10.1038/nature14539.',
      'Mozilla. “Using the Fetch API.” MDN Web Docs, 2024, https://developer.mozilla.org/fetch. Accessed 25 Oct. 2024.',
      'Myers, Glenford J., and Corey Sandler. The Art of Testing. 2nd ed., Wiley, 2004.',
    ])
  })

  it('leaves out what a source lacks', () => {
    const bare = source('bare', { title: 'Why test?' })
    expect(listOf('IEEE', bare)).toEqual(['[1] “Why test?” n.d.'])
    expect(listOf('ACM', bare)).toEqual(['[1] [n. d.]. Why test?'])
    expect(listOf('LNCS', bare)).toEqual(['1. Why test?'])
    expect(listOf('APA', bare)).toEqual(['Why test? (n.d.).'])
    expect(listOf('MLA', bare)).toEqual(['“Why test?”'])
  })

  it('has italics and links', () => {
    const [{ text }] = citePaper(['lecun'], { format: 'APA', sources: [lecun] }).references
    const marked = text.filter(({ marks }) => marks).map((part) => [part.text, part.marks?.[0].type])
    expect(marked).toEqual([
      ['Nature', 'italic'],
      ['521', 'italic'],
      ['https://doi.org/10.1038/nature14539', 'link'],
    ])
  })

  it('has only sources that are cited and still there', () => {
    const { references } = citePaper(['gone', 'he'], { format: 'IEEE', sources: [lecun, he] })
    expect(references.map(({ id }) => id)).toEqual(['he'])
  })
})

describe('citations in the text', () => {
  const sources = [lecun, he, book, page]
  const cited = sources.map(({ id }) => id)
  const cite = (format: PaperFormat, ...cites: (string | [string, string])[]) =>
    citePaper(cited, { format, sources }).textOf(
      cites.map((item) =>
        typeof item === 'string' ? { id: item, page: '' } : { id: item[0], page: item[1] },
      ),
    )

  it('are numbers in IEEE, ACM and LNCS', () => {
    expect(cite('IEEE', 'lecun')).toBe('[1]')
    expect(cite('IEEE', 'he', 'lecun')).toBe('[1], [2]')
    expect(cite('IEEE', 'lecun', 'he', 'book')).toBe('[1]–[3]')
    expect(cite('IEEE', ['lecun', '440'])).toBe('[1, p. 440]')
    // Alphabetical: He 1, LeCun 2, Mozilla 3, Myers 4.
    expect(cite('ACM', 'lecun', 'he')).toBe('[1, 2]')
    expect(cite('LNCS', 'lecun', 'he', 'page')).toBe('[1–3]')
    expect(cite('LNCS', 'he', ['lecun', '440-441'])).toBe('[1; 2, pp. 440–441]')
  })

  it('are names in APA and MLA', () => {
    expect(cite('APA', 'lecun')).toBe('(LeCun et al., 2015)')
    expect(cite('APA', ['book', '12'], 'he')).toBe('(He et al., 2016; Myers & Sandler, 2004, p. 12)')
    expect(cite('MLA', ['lecun', '440'])).toBe('(LeCun et al. 440)')
    expect(cite('MLA', ['book', '12-14'])).toBe('(Myers and Sandler 12-14)')
  })

  it('tell works of the same authors apart', () => {
    const second = source('second', { ...lecun, id: 'second', title: 'Another view of learning' })
    const both = ['lecun', 'second']
    const apa = citePaper(both, { format: 'APA', sources: [lecun, second] })
    expect(apa.textOf([{ id: 'lecun', page: '' }])).toBe('(LeCun et al., 2015b)')
    expect(plain(apa.references[0].text)).toContain('(2015a). Another view')
    const mla = citePaper(both, { format: 'MLA', sources: [lecun, second] })
    expect(mla.textOf([{ id: 'second', page: '3' }])).toBe(
      '(LeCun et al., “Another view of learning” 3)',
    )
  })

  it('show a question mark for a deleted source', () => {
    expect(cite('IEEE', 'gone')).toBe('[?]')
    expect(cite('ACM', 'he', 'gone', 'gone2', 'gone3')).toBe('[1, ?, ?, ?]')
    expect(cite('APA', 'gone')).toBe('(?)')
  })
})

describe('withCitations', () => {
  it('writes the citations and the list into a copy of the text', () => {
    const text = (value: string) => ({ type: 'text', text: value })
    const heading = (title: string) => ({ type: 'heading', attrs: { level: 1 }, content: [text(title)] })
    const citation = { type: 'citation', attrs: { cites: writeCites([{ id: 'lecun', page: '' }]) } }
    const doc = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [text('It works '), citation, text('.')] },
        heading('References'),
        { type: 'paragraph' },
      ],
    }
    const written = withCitations(doc, { format: 'LNCS', sources: [lecun, he] }).content ?? []
    expect(written.map(({ type }) => type)).toEqual([
      'paragraph',
      'heading',
      'reference',
      'paragraph',
    ])
    expect(textOf(written[0])).toBe('It works [1].')
    expect(written[2].attrs).toEqual({ label: '1.' })
    expect(doc.content).toHaveLength(3)
  })
})

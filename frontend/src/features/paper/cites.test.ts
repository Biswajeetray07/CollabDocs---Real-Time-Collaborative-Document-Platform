import { describe, expect, it } from 'vitest'
import { citesToHtml, citeText, readCites, writeCites } from './cites'

const cites = [
  { id: 'lecun2015deep', page: '5-7' },
  { id: 'he2016deep', page: '' },
]

describe('a saved citation', () => {
  it('is read back as it was written', () => {
    expect(readCites(writeCites(cites))).toEqual(cites)
  })

  it('is empty when it cannot be read', () => {
    expect(readCites('not JSON')).toEqual([])
    expect(readCites(null)).toEqual([])
    expect(readCites('[null, {"page": "5"}, {"id": "a"}]')).toEqual([{ id: 'a', page: '' }])
  })
})

describe('a citation as text', () => {
  it('names its sources by their keys', () => {
    expect(citeText(cites)).toBe('[@lecun2015deep, p. 5-7; @he2016deep]')
  })

  it('becomes a citation of the editor again', () => {
    const html = citesToHtml('It works [@lecun2015deep, pp. 5-7; @he2016deep].')
    const saved = /data-cites="([^"]*)"/.exec(html)?.[1].replaceAll('&quot;', '"')
    expect(readCites(saved)).toEqual(cites)
    expect(html).toMatch(/^It works <cite [^>]*>\[@lecun2015deep, pp. 5-7; @he2016deep\]<\/cite>\.$/)
  })

  it('leaves other brackets alone', () => {
    for (const text of ['[1]', '[citation needed]', 'me@example.com', '[@Someone Else]']) {
      expect(citesToHtml(text)).toBe(text)
    }
  })
})

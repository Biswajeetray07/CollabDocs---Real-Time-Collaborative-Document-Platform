import type { JSONContent } from '@tiptap/react'
import { describe, expect, it } from 'vitest'
import { writeCites } from './cites'
import { latexFiles } from './latex'
import type { PaperDetails, PaperFormat, PaperSource } from './types'

const tex = String.raw

const text = (value: string, ...marks: string[]): JSONContent => ({
  type: 'text',
  text: value,
  marks: marks.map((type) => ({ type })),
})
const paragraph = (...content: JSONContent[]): JSONContent => ({ type: 'paragraph', content })
const heading = (level: number, title: string): JSONContent => ({
  type: 'heading',
  attrs: { level },
  content: [text(title)],
})
const cite = (...cites: [id: string, page?: string][]): JSONContent => ({
  type: 'citation',
  attrs: { cites: writeCites(cites.map(([id, page = '']) => ({ id, page }))) },
})
const row = (type: string, ...cells: (string | JSONContent)[]): JSONContent => ({
  type: 'tableRow',
  content: cells.map((cell) =>
    typeof cell === 'string' ? { type, content: [paragraph(text(cell))] } : cell,
  ),
})

const source = (id: string): PaperSource => ({
  id,
  type: 'ARTICLE',
  title: `About ${id}`,
  authors: ['LeCun, Yann'],
  year: '2015',
  container: 'Nature',
  volume: '',
  issue: '',
  pages: '',
  publisher: '',
  edition: '',
  doi: '',
  url: '',
  accessed: '',
})

const details = (format: PaperFormat, changes: Partial<PaperDetails> = {}): PaperDetails => ({
  format,
  authors: [
    { name: 'Asha Rao', affiliation: 'Delhi University, Delhi, India', email: 'asha_r@example.com' },
    { name: 'Ben Lee', affiliation: 'Example & Sons', email: '' },
  ],
  keywords: ['editing', 'CRDT'],
  instructor: 'Dr. Smith',
  course: '',
  dueDate: '1 May 2026',
  sources: [source('one'), source('two'), source('unused')],
  ...changes,
})

const doc = (...content: JSONContent[]): JSONContent => ({ type: 'doc', content })

const paper = doc(
  heading(1, 'Abstract'),
  paragraph(text('We cut costs by 50%.')),
  heading(1, 'Introduction'),
  paragraph(text('It works '), cite(['one'], ['two']), text('.')),
  heading(2, 'Goals'),
  heading(1, 'Acknowledgments'),
  heading(1, 'References'),
  heading(1, 'Appendix'),
)

const texOf = (format: PaperFormat, content = paper, changes?: Partial<PaperDetails>) =>
  latexFiles('Fast & Safe', details(format, changes), content)['paper.tex']

/** Just the text of a paper. */
const bodyOf = (format: PaperFormat, ...content: JSONContent[]) =>
  texOf(format, doc(...content), { keywords: [], authors: [] })

describe('a paper in LaTeX', () => {
  it('follows the IEEE sample', () => {
    const made = texOf('IEEE')
    expect(made).toContain(tex`\documentclass[conference]{IEEEtran}`)
    expect(made).toContain(tex`\title{Fast \& Safe}`)
    expect(made).toContain(
      [
        tex`\author{\IEEEauthorblockN{Asha Rao}`,
        tex`\IEEEauthorblockA{Delhi University,\\`,
        tex`Delhi,\\`,
        tex`India\\`,
        tex`asha\_r@example.com}`,
        tex`\and`,
        tex`\IEEEauthorblockN{Ben Lee}`,
        tex`\IEEEauthorblockA{Example \& Sons}}`,
      ].join('\n'),
    )
    expect(made).toContain('\\begin{abstract}\nWe cut costs by 50\\%.\n\\end{abstract}')
    expect(made).toContain('\\begin{IEEEkeywords}\nediting, CRDT\n\\end{IEEEkeywords}')
    expect(made).toContain(tex`\section{Introduction}`)
    expect(made).toContain(tex`\subsection{Goals}`)
    expect(made).toContain(tex`\section*{Acknowledgments}`)
    expect(made).not.toContain('{References}')
    // The appendix stays below the list.
    expect(made.indexOf(tex`\section{Appendix}`)).toBeGreaterThan(
      made.indexOf(tex`\bibliography{references}`),
    )
  })

  it('has the abstract of ACM before its title is made', () => {
    const made = texOf('ACM')
    expect(made).toContain(tex`\documentclass[sigconf,nonacm]{acmart}`)
    expect(made).toContain(tex`\affiliation{\institution{Example \& Sons}\country{}}`)
    expect(made.indexOf(tex`\begin{abstract}`)).toBeLessThan(made.indexOf(tex`\maketitle`))
    expect(made).toContain(tex`\bibliographystyle{ACM-Reference-Format}`)
  })

  it('numbers the universities in LNCS', () => {
    const made = texOf('LNCS')
    expect(made).toContain('\\author{Asha Rao\\inst{1} \\and\nBen Lee\\inst{2}}')
    expect(made).toContain(tex`\keywords{editing \and CRDT}`)
    expect(made).toContain(tex`\bibliographystyle{splncs04}`)
  })

  it('is a student paper in APA', () => {
    const made = texOf('APA')
    expect(made).toContain(tex`\documentclass[stu,12pt,floatsintext]{apa7}`)
    expect(made).toContain(tex`\authorsnames[1,2]{{Asha Rao},{Ben Lee}}`)
    expect(made).toContain(
      tex`\authorsaffiliations{{Delhi University, Delhi, India},{Example \& Sons}}`,
    )
    expect(made).toContain(tex`\course{}`)
    expect(made).toContain(tex`\professor{Dr. Smith}`)
    expect(made).toContain(tex`\abstract{We cut costs by 50\%.}`)
    expect(made).not.toContain('Introduction')
    expect(made).toContain(tex`\parencite{one,two}`)
    expect(made).toContain(tex`\printbibliography`)
  })

  it('has no abstract or keywords in MLA', () => {
    const made = texOf('MLA')
    expect(made).toContain('\\noindent Asha Rao\\newline\nBen Lee\\newline\nDr. Smith\\newline\n1 May')
    expect(made).toContain(tex`\fancyhead[R]{Rao \thepage}`)
    expect(made).toContain('Works Cited')
    expect(made).not.toContain('We cut costs')
    expect(made).not.toContain('CRDT')
  })

  it('has only cited sources in its list, and no list without them', () => {
    const { 'references.bib': bib } = latexFiles('Paper', details('IEEE'), paper)
    expect(bib).toContain('@article{one,')
    expect(bib).toContain('@article{two,')
    expect(bib).not.toContain('unused')

    const files = latexFiles('Paper', details('APA'), doc(paragraph(text('Nothing cited.'))))
    expect(Object.keys(files)).toEqual(['paper.tex'])
    expect(files['paper.tex']).not.toContain('bibliography')
    expect(files['paper.tex']).not.toContain('references.bib')
  })
})

describe('the text of a paper in LaTeX', () => {
  it('cites with pages', () => {
    const cites = paragraph(cite(['one', '5'], ['two', '7-9'], ['three']))
    expect(bodyOf('ACM', cites)).toContain(
      tex`\cite[p.~5]{one}, \cite[pp.~7--9]{two}, \cite{three}`,
    )
    expect(bodyOf('APA', cites)).toContain(tex`{\parencites[5]{one}[7--9]{two}{three}}`)
    expect(bodyOf('MLA', paragraph(cite(['one', '5'])))).toContain(tex`\autocite[5]{one}`)
  })

  it('starts sections at whatever heading level the paper uses', () => {
    const made = bodyOf('ACM', heading(2, 'One'), heading(3, 'Inside'), heading(2, 'Two'))
    expect(made).toContain(tex`\section{One}`)
    expect(made).toContain(tex`\subsection{Inside}`)
    expect(made).toContain(tex`\section{Two}`)
  })

  it('keeps formatting and links', () => {
    const link = (value: string, href: string): JSONContent => ({
      type: 'text',
      text: value,
      marks: [{ type: 'link', attrs: { href } }],
    })
    const made = bodyOf(
      'IEEE',
      paragraph(
        text('both', 'bold', 'italic'),
        text('gone', 'strike'),
        link('here', 'https://a.org/50%25'),
        link('https://b.org/x_y', 'https://b.org/x_y'),
      ),
    )
    expect(made).toContain(tex`\textit{\textbf{both}}\sout{gone}`)
    expect(made).toContain(tex`\href{https://a.org/50\%25}{here}\url{https://b.org/x_y}`)
    expect(made).toContain(tex`\usepackage[normalem]{ulem}`)
  })

  it('writes lists inside lists, code and quotes', () => {
    const item = (...content: JSONContent[]) => ({ type: 'listItem', content })
    const made = bodyOf(
      'LNCS',
      {
        type: 'orderedList',
        attrs: { start: 3 },
        content: [
          item(paragraph(text('[Third]')), {
            type: 'bulletList',
            content: [item(paragraph(text('Inside')))],
          }),
        ],
      },
      { type: 'codeBlock', content: [text('if (a && b) {}')] },
      { type: 'blockquote', content: [paragraph(text('Said'))] },
    )
    expect(made).toContain(
      '\\begin{enumerate}\n\\setcounter{enumi}{2}\n\\item {[}Third{]}\n\n\\begin{itemize}\n\\item Inside\n',
    )
    expect(made).toContain('\\begin{verbatim}\nif (a && b) {}\n\\end{verbatim}')
    expect(made).toContain('\\begin{quote}\nSaid\n\\end{quote}')
  })

  it('writes formulas, and sentences that go on around them', () => {
    const math = (latex: string): JSONContent => ({ type: 'math', attrs: { latex } })
    const equation = (latex: string): JSONContent => ({ type: 'equation', attrs: { latex } })
    const content = [
      paragraph(text('Given '), math('x ≤ 2'), text(' we get')),
      equation(tex`f: \R \to \cancel{y}`),
      paragraph(text('as shown.')),
      { type: 'blockquote', content: [equation('x²')] },
    ]
    const made = bodyOf('IEEE', ...content)
    expect(made).toContain(
      [
        tex`Given $x \ensuremath{\leq} 2$ we get`,
        tex`\begin{equation}`,
        tex`f: \R \to \cancel{y}`,
        tex`\end{equation}`,
        'as shown.',
      ].join('\n'),
    )
    // Only equations between paragraphs have a number.
    expect(made).toContain('\\begin{equation*}\nx^{2}\n\\end{equation*}')
    expect(made).toContain(tex`\usepackage{amsmath,amssymb}`)
    expect(made).toContain(tex`\usepackage{cancel}`)
    expect(made).toContain(tex`\providecommand{\R}{\mathbb{R}}`)
    expect(made).not.toContain(tex`\providecommand{\N}`)
    expect(bodyOf('ACM', ...content)).not.toContain('amssymb')
    expect(bodyOf('IEEE', paragraph(text('None')))).not.toContain('amsmath')
  })

  it('sets a small table as wide as its text, with its caption above', () => {
    const made = bodyOf(
      'IEEE',
      { type: 'tableCaption', content: [text('Results')] },
      {
        type: 'table',
        content: [row('tableHeader', 'Method', 'Score'), row('tableCell', '*Ours', '91%')],
      },
    )
    expect(made).toContain(
      [
        tex`\begin{table}[!t]`,
        tex`\caption{Results}`,
        tex`\centering`,
        tex`\begin{tabular}{*{2}{l}}`,
        tex`\toprule`,
        tex`Method & Score \\`,
        tex`\midrule`,
        tex`{}*Ours & 91\% \\`,
        tex`\bottomrule`,
        tex`\end{tabular}`,
        tex`\end{table}`,
      ].join('\n'),
    )
  })

  it('wraps long text in tables and keeps cells that span', () => {
    const long = 'A sentence that is much too long for one column of a paper.'
    const cell = (value: string, attrs: object): JSONContent => ({
      type: 'tableCell',
      attrs,
      content: [paragraph(text(value))],
    })
    const made = bodyOf('ACM', {
      type: 'table',
      content: [
        row('tableCell', cell('Tall', { rowspan: 2 }), cell('Wide', { colspan: 2 })),
        row('tableCell', long, 'Last'),
      ],
    })
    expect(made).toContain(tex`p{\dimexpr\linewidth*1/3-2\tabcolsep\relax}`)
    expect(made).toContain(tex`p{\dimexpr\linewidth*2/3-2\tabcolsep\relax}}{Wide} \\`)
    expect(made).toContain(`\n & ${long} & Last \\\\`)
    expect(made).toContain('\\begin{center}\n\\begin{tabular}')
  })
})

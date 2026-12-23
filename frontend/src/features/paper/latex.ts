import type { JSONContent } from '@tiptap/react'
import { toBibtex } from './bibtex'
import { citedInJson } from './citations'
import { CITATION_NODE, citeText, readCites } from './cites'
import { environment, latexParts } from './latex-body'
import { latexText } from './latex-text'
import { hasMath } from './math'
import { distinct, splitPaper, surname, withoutIntroductionHeading } from './paper-parts'
import type { PaperAuthor, PaperDetails } from './types'
import { zipFiles } from './zip'

/*
 * A paper as LaTeX files to upload to Overleaf, set up as the official samples of each format do
 * it (IEEEtran's bare_conf.tex, acmart's sigconf sample, llncsdoc, apa7's samples). MLA has no
 * class of its own: a plain article with its rules. We never run LaTeX.
 */

const tex = String.raw

/** What the format's file is put together from, already in LaTeX. */
interface Parts {
  title: string
  authors: PaperAuthor[]
  keywords: string[]
  /** Teacher, course and due date. */
  instructor: string
  course: string
  dueDate: string
  abstract: string
  body: string
  /** What stands below the references, such as an appendix. */
  after: string
  hasSources: boolean
  /** The packages the text needs, one per line. */
  packages: string[]
}

const joinLines = (...lines: (string | false | string[])[]) =>
  lines
    .flat()
    .filter((line) => line !== false)
    .join('\n')

const FONT_ENCODING = tex`\usepackage[T1]{fontenc}`
/** After the other packages, as it asks for. */
const LINKS = tex`\usepackage[hidelinks]{hyperref}`

function bibtexList(style: string, { hasSources }: Parts): string[] {
  if (!hasSources) return []
  return ['', tex`\bibliographystyle{${style}}`, tex`\bibliography{references}`]
}

/** For APA and MLA, whose lists of references BibTeX cannot write. */
function biblatex(style: string, { hasSources }: Parts): string[] {
  return [
    tex`\usepackage[american]{babel}`,
    tex`\usepackage{csquotes}`,
    tex`\usepackage[style=${style},backend=biber]{biblatex}`,
    ...(hasSources ? [tex`\addbibresource{references.bib}`] : []),
  ]
}

function ieee(parts: Parts): string {
  const people = parts.authors.map(({ name, affiliation, email }) => {
    // Three authors stand side by side, so a long affiliation is broken at its commas.
    const lines = [...affiliation.split(/(?<=,)\s+/), email].filter(Boolean)
    const below = lines.length > 0 && `\\IEEEauthorblockA{${lines.join('\\\\\n')}}`
    return joinLines(tex`\IEEEauthorblockN{${name}}`, below)
  })
  return joinLines(
    tex`\documentclass[conference]{IEEEtran}`,
    FONT_ENCODING,
    tex`\usepackage{cite}`,
    parts.packages,
    LINKS,
    '',
    tex`\title{${parts.title}}`,
    tex`\author{${people.join('\n\\and\n')}}`,
    '',
    tex`\begin{document}`,
    tex`\maketitle`,
    parts.abstract !== '' && `\n${environment('abstract', parts.abstract)}`,
    parts.keywords.length > 0 && `\n${environment('IEEEkeywords', parts.keywords.join(', '))}`,
    '',
    parts.body,
    bibtexList('IEEEtran', parts),
    parts.after && `\n${parts.after}`,
    tex`\end{document}`,
  )
}

function acm(parts: Parts): string {
  const { authors } = parts
  const people = authors.map(({ name, affiliation, email }) =>
    joinLines(
      tex`\author{${name}}`,
      // Also without one: authors in a row without it would share that of the next.
      tex`\affiliation{\institution{${affiliation}}\country{}}`,
      email !== '' && tex`\email{${email}}`,
    ),
  )
  return joinLines(
    '% When the paper is accepted: take out "nonacm", add the commands from ACM\'s rights form,',
    "% and move each author's city and country into \\city{} and \\country{}.",
    tex`\documentclass[sigconf,nonacm]{acmart}`,
    parts.packages,
    '',
    tex`\begin{document}`,
    '',
    tex`\title{${parts.title}}`,
    people,
    authors.length > 2 && tex`\renewcommand{\shortauthors}{${surname(authors[0].name)} et al.}`,
    parts.abstract !== '' && `\n${environment('abstract', parts.abstract)}`,
    parts.keywords.length > 0 && `\n\\keywords{${parts.keywords.join(', ')}}`,
    '',
    tex`\maketitle`,
    '',
    parts.body,
    bibtexList('ACM-Reference-Format', parts),
    parts.after && `\n${parts.after}`,
    tex`\end{document}`,
  )
}

function lncs(parts: Parts): string {
  const places = distinct(parts.authors.map(({ affiliation }) => affiliation))
  const emails = distinct(parts.authors.map(({ email }) => email))
  const people = parts.authors.map(({ name, affiliation }) => {
    const isNumbered = affiliation !== '' && places.length > 1
    return isNumbered ? `${name}\\inst{${places.indexOf(affiliation) + 1}}` : name
  })
  const institutes = [
    places.join(' \\and\n'),
    emails.length > 0 ? `\\email{${emails.join(', ')}}` : '',
  ]
  const keywords =
    parts.keywords.length > 0 ? `\\keywords{${parts.keywords.join(' \\and ')}}` : ''
  const abstract = [parts.abstract, keywords].filter(Boolean).join('\n\n')
  return joinLines(
    tex`\documentclass{llncs}`,
    FONT_ENCODING,
    tex`\usepackage{cite}`,
    parts.packages,
    LINKS,
    '',
    tex`\begin{document}`,
    '',
    tex`\title{${parts.title}}`,
    tex`\author{${people.join(' \\and\n')}}`,
    tex`\institute{${institutes.filter(Boolean).join('\\\\\n')}}`,
    tex`\maketitle`,
    abstract !== '' && `\n${environment('abstract', abstract)}`,
    '',
    parts.body,
    bibtexList('splncs04', parts),
    parts.after && `\n${parts.after}`,
    tex`\end{document}`,
  )
}

function apa(parts: Parts): string {
  const { authors } = parts
  const places = distinct(authors.map(({ affiliation }) => affiliation))
  // With several universities a small number says who is where; "~" prints none.
  const numbers = authors.map(({ affiliation }) =>
    affiliation ? String(places.indexOf(affiliation) + 1) : '{~}',
  )
  const listed = (items: string[]) => items.map((item) => `{${item}}`).join(',')
  return joinLines(
    tex`\documentclass[stu,12pt,floatsintext]{apa7}`,
    FONT_ENCODING,
    biblatex('apa', parts),
    parts.packages,
    tex`\hypersetup{hidelinks}`,
    '',
    tex`\title{${parts.title}}`,
    tex`\authorsnames${places.length > 1 ? `[${numbers.join(',')}]` : ''}{${listed(authors.map(({ name }) => name))}}`,
    // Also when empty: the class would print "Affiliation", "Course Title" and so on.
    tex`\authorsaffiliations{${listed(places)}}`,
    tex`\course{${parts.course}}`,
    tex`\professor{${parts.instructor}}`,
    tex`\duedate{${parts.dueDate}}`,
    // One paragraph, as APA wants it. An empty line could also end the command too early.
    parts.abstract !== '' && `\\abstract{${parts.abstract.replaceAll('\n\n', ' ')}}`,
    parts.keywords.length > 0 && tex`\keywords{${parts.keywords.join(', ')}}`,
    '',
    tex`\begin{document}`,
    tex`\maketitle`,
    parts.body,
    parts.hasSources && `\n\\printbibliography`,
    parts.after && `\n${parts.after}`,
    tex`\end{document}`,
  )
}

function mla(parts: Parts): string {
  const { authors } = parts
  const heading = [
    ...authors.map(({ name }) => name),
    parts.instructor,
    parts.course,
    parts.dueDate,
  ].filter(Boolean)
  return joinLines(
    tex`\documentclass[12pt]{article}`,
    tex`\usepackage[letterpaper,margin=1in,headheight=15pt]{geometry}`,
    FONT_ENCODING,
    tex`\usepackage{mathptmx}`,
    biblatex('mla', parts),
    parts.packages,
    '',
    '% Double spacing, and every paragraph indented',
    tex`\usepackage{setspace}`,
    tex`\doublespacing`,
    tex`\usepackage{indentfirst}`,
    tex`\setlength{\parindent}{0.5in}`,
    '',
    '% Surname and page number at the top right',
    tex`\usepackage{fancyhdr}`,
    tex`\pagestyle{fancy}`,
    tex`\fancyhf{}`,
    tex`\fancyhead[R]{${authors[0] ? surname(authors[0].name) : ''} \thepage}`,
    tex`\renewcommand{\headrulewidth}{0pt}`,
    '',
    '% Headings and table captions',
    tex`\usepackage{titlesec}`,
    tex`\setcounter{secnumdepth}{0}`,
    tex`\titleformat*{\section}{\normalsize\bfseries}`,
    tex`\titleformat*{\subsection}{\normalsize\itshape}`,
    tex`\titleformat*{\subsubsection}{\normalsize\bfseries\centering}`,
    tex`\usepackage[labelsep=newline,justification=raggedright,singlelinecheck=false]{caption}`,
    LINKS,
    '',
    tex`\begin{document}`,
    '',
    heading.length > 0 && `\\noindent ${heading.join('\\newline\n')}\n`,
    environment('center', parts.title),
    '',
    parts.body,
    parts.hasSources && [
      '',
      tex`\newpage`,
      environment('center', 'Works Cited'),
      tex`\printbibliography[heading=none]`,
    ],
    parts.after && `\n${parts.after}`,
    tex`\end{document}`,
  )
}

const WRITERS = { IEEE: ieee, ACM: acm, LNCS: lncs, APA: apa, MLA: mla }

/** Commands that work while writing (KaTeX knows them) but that LaTeX must be given first. */
const MATH_COMMANDS: [commands: string, line: string][] = [
  ['cancel|bcancel|xcancel', tex`\usepackage{cancel}`],
  ['color|textcolor', tex`\usepackage{xcolor}`],
  ['mathscr', tex`\usepackage{mathrsfs}`],
  ['bm', tex`\usepackage{bm}`],
  ['R', tex`\providecommand{\R}{\mathbb{R}}`],
  ['N', tex`\providecommand{\N}{\mathbb{N}}`],
  ['Z', tex`\providecommand{\Z}{\mathbb{Z}}`],
  ['argmax', tex`\providecommand{\argmax}{\operatorname*{arg\,max}}`],
  ['argmin', tex`\providecommand{\argmin}{\operatorname*{arg\,min}}`],
]

const mathCommands = (text: string) =>
  MATH_COMMANDS.filter(([commands]) =>
    new RegExp(`\\\\(${commands})(?![a-zA-Z])`).test(text),
  ).map(([, line]) => line)

/** With a text for each citation, so that a paragraph or cell with nothing else is not empty. */
function withCiteText(node: JSONContent): JSONContent {
  if (node.type === CITATION_NODE) return { ...node, text: citeText(readCites(node.attrs?.cites)) }
  return node.content ? { ...node, content: node.content.map(withCiteText) } : node
}

/** The files by name: paper.tex, and references.bib when the text cites sources. */
export function latexFiles(
  name: string,
  details: PaperDetails,
  doc: JSONContent,
): Record<string, string> {
  const { format } = details
  const parts = splitPaper(withCiteText(doc))
  const [abstract, body, , after] = latexParts(
    [
      parts.abstract,
      format === 'APA' ? withoutIntroductionHeading(parts.body) : parts.body,
      // LaTeX writes this heading itself, above the list.
      parts.references.slice(0, 1),
      parts.references.slice(1),
    ],
    format,
  )
  const cited = new Set(citedInJson(doc))
  const sources = details.sources.filter(({ id }) => cited.has(id))

  const text = [abstract, body, after].join('\n')
  const packages = [
    ...(text.includes('\\begin{tabular}') ? [tex`\usepackage{array,booktabs}`] : []),
    ...(/\\(uline|sout)\{/.test(text) ? [tex`\usepackage[normalem]{ulem}`] : []),
    // ACM's class brings its own, which another would clash with.
    ...(hasMath(doc) && format !== 'ACM' ? [tex`\usepackage{amsmath,amssymb}`] : []),
    ...(hasMath(doc) ? mathCommands(text) : []),
  ]
  const paper = WRITERS[format]({
    title: latexText(name),
    authors: details.authors.map((author) => ({
      name: latexText(author.name),
      affiliation: latexText(author.affiliation),
      email: latexText(author.email),
    })),
    keywords: details.keywords.map(latexText),
    instructor: latexText(details.instructor),
    course: latexText(details.course),
    dueDate: latexText(details.dueDate),
    abstract,
    body,
    after,
    hasSources: sources.length > 0,
    packages,
  })
  return {
    'paper.tex': `${paper}\n`,
    ...(sources.length > 0 && { 'references.bib': toBibtex(sources, format) }),
  }
}

export const latexZip = (name: string, details: PaperDetails, doc: JSONContent): Blob =>
  zipFiles(latexFiles(name, details, doc))

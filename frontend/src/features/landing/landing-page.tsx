import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import { CheckIcon, SparkleIcon } from '@/components/icons'
import { Logo } from '@/components/layout/logo'
import { buttonStyles } from '@/components/ui/button-styles'
import { cn } from '@/lib/cn'
import { useDocumentTitle } from '@/lib/document-title'
import { DraftToApproved } from './draft-to-approved'
import { Faq } from './faq'
import { FeatureCards } from './feature-cards'
import { PrdSheet } from './prd-sheet'
import { Reveal } from './reveal'
import { SampleBoard } from './sample-board'
import { useScrollProgress } from './use-scroll-progress'

/** One width and side margin for every section. */
const column = 'mx-auto w-full max-w-6xl px-5'
const sectionTitle = 'text-display md:text-hero'
/** A section a link in the bar jumps to stops below the bar. */
const anchored = 'scroll-mt-20'

/** The sections the bar and the footer lead to. */
const places = [
  { href: '#features', label: 'Features' },
  { href: '#kinds', label: 'Document types' },
  { href: '#how', label: 'How it works' },
  { href: '#faq', label: 'Questions' },
]

const navLink =
  'rounded-field px-2.5 py-1.5 text-ui text-ink-muted transition-colors hover:text-ink-strong'

/** For the parts of the first screen: each arrives a moment after the one before. */
const after = (delay: number) => ({ '--delay': `${delay}ms` }) as CSSProperties

/**
 * "/" for visitors who are not signed in (see RequireAuth): what CollabDocs is, shown with its
 * own pages. Everything said here is something the app does.
 */
export default function LandingPage() {
  useDocumentTitle('Write documents together')

  return (
    <div className="landing-page min-h-svh desk">
      <header className="sticky top-0 z-30 border-b border-line bg-desk/85 backdrop-blur">
        <div className={cn(column, 'flex h-16 items-center gap-6')}>
          <a href="#top" aria-label="CollabDocs, to the top of the page" className="rounded-field">
            <Logo />
          </a>
          <nav aria-label="On this page" className="hidden items-center gap-1 md:flex">
            {places.map(({ href, label }) => (
              <a key={href} href={href} className={navLink}>
                {label}
              </a>
            ))}
          </nav>
          <nav aria-label="Account" className="ml-auto flex items-center gap-1 sm:gap-2">
            <Link to="/login" className={buttonStyles({ variant: 'ghost' })}>
              Log in
            </Link>
            <Link to="/register" className={buttonStyles()}>
              Create an account
            </Link>
          </nav>
        </div>
      </header>

      <main id="top">
        <Hero />
        <Facts />
        <DraftToApproved />
        <Features />
        <Kinds />
        <Board />
        <Assistant />
        <HowItWorks />
        <Roles />
        <Exports />
        <Questions />
        <Close />
      </main>

      <Footer />
    </div>
  )
}

/** What there is, counted: every number here can be checked in the app. */
const facts = [
  ['6', 'kinds of document'],
  ['5', 'research paper formats'],
  ['3', 'resume designs'],
  ['4', 'roles in a workspace'],
]

function Facts() {
  return (
    <section aria-label="CollabDocs in numbers" className={cn(column, 'pb-8')}>
      <dl className="grid grid-cols-2 border-y border-line md:grid-cols-4">
        {facts.map(([count, what]) => (
          <div key={what} className="flex flex-col-reverse gap-1 px-1 py-6 md:px-6 md:first:pl-1">
            <dt className="text-body text-ink-muted">{what}</dt>
            <dd className="font-display text-hero font-extrabold text-ink-strong">{count}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function Features() {
  return (
    <section id="features" aria-labelledby="features-title" className={cn(column, anchored, 'py-24')}>
      <Reveal>
        <h2 id="features-title" className={cn(sectionTitle, 'max-w-2xl')}>
          Everything a team needs around the page
        </h2>
      </Reveal>
      <div className="mt-12">
        <FeatureCards />
      </div>
    </section>
  )
}

/** A real order: each step needs the one before it. */
const firstSteps = [
  ['Create a workspace', 'One place for a team, with its own folders, members and chat.'],
  ['Invite your team', 'By email, each with a role: admin, editor or viewer.'],
  ['Pick a kind of document', 'Start writing, and everyone you invited can join in at once.'],
]

function HowItWorks() {
  return (
    <section id="how" aria-labelledby="how-title" className={cn(column, anchored, 'py-24')}>
      <Reveal>
        <h2 id="how-title" className={sectionTitle}>
          Three steps to your first shared page
        </h2>
      </Reveal>
      <ol className="mt-12 grid gap-x-10 md:grid-cols-3">
        {firstSteps.map(([title, text], index) => (
          <li key={title}>
            <Reveal delay={index * 80} className="flex h-full flex-col gap-3 border-t-2 border-sky py-6">
              <span className="font-display text-hero font-extrabold text-sky-deep">{index + 1}</span>
              <h3 className="text-heading">{title}</h3>
              <p className="text-body text-ink-muted">{text}</p>
            </Reveal>
          </li>
        ))}
      </ol>
    </section>
  )
}

function Questions() {
  return (
    <section
      id="faq"
      aria-labelledby="faq-title"
      className={cn(
        column,
        anchored,
        'grid gap-10 py-24 md:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] md:gap-14',
      )}
    >
      <div className="flex flex-col items-start gap-4">
        <h2 id="faq-title" className={sectionTitle}>
          Questions people ask first
        </h2>
        <p className="text-body-lg text-ink-muted">
          The quickest way to the rest of the answers is to try it with one page.
        </p>
      </div>
      <Faq />
    </section>
  )
}

const footerTitle = 'text-small font-medium text-ink-muted'
const footerLink =
  'rounded-chip text-ui text-ink-strong underline decoration-transparent underline-offset-4 transition-colors hover:decoration-sky'

function Footer() {
  return (
    <footer className="border-t border-line">
      <div className={cn(column, 'grid gap-10 py-14 sm:grid-cols-2 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]')}>
        <div className="flex flex-col items-start gap-4">
          <Logo />
          <p className="max-w-xs text-body text-ink-muted">
            Write, share and edit documents together, in real time.
          </p>
        </div>
        <nav aria-label="Product" className="flex flex-col items-start gap-3">
          <p className={footerTitle}>Product</p>
          {places.map(({ href, label }) => (
            <a key={href} href={href} className={footerLink}>
              {label}
            </a>
          ))}
        </nav>
        <nav aria-label="Your account" className="flex flex-col items-start gap-3">
          <p className={footerTitle}>Your account</p>
          <Link to="/register" className={footerLink}>
            Create an account
          </Link>
          <Link to="/login" className={footerLink}>
            Log in
          </Link>
          <Link to="/forgot-password" className={footerLink}>
            Reset your password
          </Link>
        </nav>
      </div>
      <p className={cn(column, 'border-t border-line py-6 text-small text-ink-muted')}>
        © 2026 CollabDocs
      </p>
    </footer>
  )
}

function Hero() {
  const hero = useScrollProgress<HTMLElement>('through')

  return (
    <section
      ref={hero}
      className={cn(
        column,
        'grid items-center gap-12 pt-14 pb-20 lg:min-h-[calc(100svh-4rem)] lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:py-16',
      )}
    >
      <div className="flex flex-col items-start gap-6">
        <h1 className="landing-enter text-giant font-extrabold">
          Write it together, at the same time.
        </h1>
        <p className="landing-enter max-w-md text-body-lg text-ink-muted" style={after(90)}>
          One workspace for your team&apos;s documents, PRDs, roadmaps, papers, posts and resumes.
          Everyone edits the same page live.
        </p>
        <div className="landing-enter flex flex-wrap gap-3" style={after(180)}>
          <Link to="/register" className={buttonStyles({ size: 'lg' })}>
            Create an account
          </Link>
          <Link to="/login" className={buttonStyles({ variant: 'secondary', size: 'lg' })}>
            Log in
          </Link>
        </div>
      </div>
      <div className="landing-enter" style={after(120)}>
        {/* The page leaves a little faster than the words beside it. */}
        <div style={{ translate: '0 calc((var(--p, 0.5) - 0.5) * -140px)' }}>
          <PrdSheet step={0} className="lg:-rotate-1" />
        </div>
      </div>
    </section>
  )
}

const kinds = [
  {
    name: 'Document',
    line: 'For notes, plans and anything without a set shape.',
    has: [
      'Headings, lists, tables, checklists and code',
      'Comments beside the text',
      'Every saved version, with restore',
    ],
  },
  {
    name: 'PRD',
    line: 'For deciding what to build.',
    has: [
      'An owner, a target date and an approval',
      'Numbered requirements with a priority and a status',
      'The approved version kept in the history',
    ],
  },
  {
    name: 'Roadmap',
    line: 'For planning the order of work on a board.',
    has: [
      'Topics, subtopics, notes and sections you drag',
      'Lines between topics',
      'Progress that everyone shares',
    ],
  },
  {
    name: 'Research paper',
    line: 'For a paper in the format its venue asks for.',
    has: [
      'IEEE, ACM, Springer LNCS, APA 7 and MLA 9',
      'Sources, citations and a reference list',
      'Equations, and export to Word and LaTeX',
    ],
  },
  {
    name: 'Blog post',
    line: 'For writing that goes public.',
    has: [
      'A summary, tags and a preview as readers see it',
      'Publishing by an owner or admin',
      'A public link anyone can read',
    ],
  },
  {
    name: 'Resume',
    line: 'For a resume that prints in one column.',
    has: [
      'Three designs you can adjust',
      'PDF and Word export',
      'Contact details that are never sent to the assistant',
    ],
  },
]

function Kinds() {
  const [chosen, setChosen] = useState(0)
  const kind = kinds[chosen]

  return (
    <section id="kinds" aria-labelledby="kinds-title" className={cn(column, anchored, 'py-24')}>
      <Reveal>
        <h2 id="kinds-title" className={cn(sectionTitle, 'max-w-2xl')}>
          Six kinds of document, each with its own tools
        </h2>
      </Reveal>
      <div className="mt-12 grid gap-10 md:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] md:gap-14">
        <ul className="flex flex-col border-b border-line">
          {kinds.map(({ name }, index) => (
            <li key={name} className="border-t border-line">
              <button
                type="button"
                aria-pressed={index === chosen}
                onClick={() => setChosen(index)}
                className={cn(
                  'w-full py-4 text-left font-display text-heading font-bold transition-colors md:text-title',
                  index === chosen ? 'text-sky-deep' : 'text-ink-muted hover:text-ink-strong',
                )}
              >
                {name}
              </button>
            </li>
          ))}
        </ul>
        <div aria-live="polite" className="rounded-panel bg-canvas p-7 shadow-sheet sm:p-10">
          <h3 className="text-title">{kind.name}</h3>
          <p className="mt-2 text-body-lg text-ink-muted">{kind.line}</p>
          <ul className="mt-8 flex flex-col">
            {kind.has.map((item) => (
              <li key={item} className="flex items-start gap-3 border-t border-line py-3.5 text-body">
                <CheckIcon className="mt-0.5 size-5 shrink-0 text-sky-deep" />
                {item}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}

function Board() {
  return (
    <section
      aria-labelledby="board"
      className={cn(
        column,
        'grid items-center gap-12 py-24 md:grid-cols-[minmax(0,6fr)_minmax(0,4fr)] md:gap-14',
      )}
    >
      <SampleBoard />
      <Reveal className="flex flex-col gap-4">
        <h2 id="board" className={sectionTitle}>
          Plan the work on a board
        </h2>
        <p className="text-body-lg text-ink-muted">
          Drag topics into order and pull a line from one to the next. A topic turns teal when
          someone starts it and green when it is done, for the whole team at once.
        </p>
      </Reveal>
    </section>
  )
}

const assistantFacts = [
  'It reads the open document and can search your workspace.',
  'It marks its changes in the text. You accept or reject each one.',
  'On a resume it never invents facts, and your contact details are never sent to it.',
]

function Assistant() {
  return (
    <section
      aria-labelledby="assistant"
      className={cn(
        column,
        'grid items-center gap-12 py-24 md:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] md:gap-14',
      )}
    >
      <Reveal className="flex flex-col gap-6">
        <h2 id="assistant" className={sectionTitle}>
          An assistant that asks before it changes anything
        </h2>
        <ul className="flex flex-col border-b border-line">
          {assistantFacts.map((fact) => (
            <li key={fact} className="border-t border-line py-3.5 text-body">
              {fact}
            </li>
          ))}
        </ul>
      </Reveal>

      {/* A short conversation as the panel shows it. Decoration: the list beside it says it. */}
      <Reveal delay={90}>
        <div
          aria-hidden="true"
          className="flex flex-col gap-4 rounded-panel bg-canvas p-6 text-small shadow-sheet select-none sm:p-8"
        >
          <p className="max-w-[85%] self-end rounded-card bg-surface-soft px-3 py-2 text-ink-strong">
            Shorten the problem section.
          </p>
          <div className="flex gap-2.5">
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-wash text-brand-deep">
              <SparkleIcon className="size-3.5" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <p>I reworded the first sentence. The change is marked in the text.</p>
              <div className="flex flex-col gap-2 rounded-card p-3 ring-1 ring-line ring-inset">
                <p className="font-medium text-ink-strong">1 reworded</p>
                <p>
                  <span className="edit-removed">
                    One in three shoppers leaves at the payment step.
                  </span>{' '}
                  <span className="edit-added">A third of shoppers leave at payment.</span>
                </p>
                <p className="flex gap-1.5">
                  <span className="rounded-card bg-primary px-3 py-1.5 font-medium text-on-primary">
                    Accept all
                  </span>
                  <span className="rounded-card px-3 py-1.5 font-medium text-ink-strong shadow-edge">
                    Reject all
                  </span>
                </p>
              </div>
            </div>
          </div>
        </div>
      </Reveal>
    </section>
  )
}

const abilities = ['Read', 'Comment', 'Edit', 'Approve and publish', 'Invite people']
const roles: { name: string; can: boolean[] }[] = [
  { name: 'Owner', can: [true, true, true, true, true] },
  { name: 'Admin', can: [true, true, true, true, true] },
  { name: 'Editor', can: [true, true, true, false, false] },
  { name: 'Viewer', can: [true, false, false, false, false] },
]

function Roles() {
  return (
    <section aria-labelledby="roles" className={cn(column, 'py-24')}>
      <h2 id="roles" className={sectionTitle}>
        Who can do what
      </h2>
      <p className="mt-4 max-w-2xl text-body-lg text-ink-muted">
        Everyone in a workspace has a role. On a single document, a member can also be made a
        viewer, a commenter or an editor.
      </p>
      <div className="mt-10 overflow-x-auto rounded-panel bg-canvas shadow-sheet">
        <table className="w-full min-w-136 border-collapse text-left text-body">
          <thead>
            <tr>
              <td />
              {abilities.map((ability) => (
                <th key={ability} scope="col" className="px-5 py-4 text-small font-medium text-ink-muted">
                  {ability}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {roles.map(({ name, can }) => (
              <tr key={name} className="border-t border-line">
                <th scope="row" className="px-5 py-4 font-semibold text-ink-strong">
                  {name}
                </th>
                {can.map((yes, index) => (
                  <td key={abilities[index]} className="px-5 py-4">
                    {yes ? (
                      <CheckIcon className="size-5 text-sky-deep" />
                    ) : (
                      <span aria-hidden="true" className="text-ink-faint">
                        –
                      </span>
                    )}
                    <span className="sr-only">{yes ? 'Yes' : 'No'}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

const waysOut = [
  ['PDF', 'Any document, as it looks on its pages. Print it or save it.'],
  ['Word', 'A .docx file of any document.'],
  ['LaTeX', 'A .zip of a research paper, in its format.'],
  ['Markdown and HTML', 'A blog post, copied for another site.'],
  ['A public link', 'A published blog post, for readers without an account.'],
]

function Exports() {
  return (
    <section
      aria-labelledby="exports"
      className={cn(column, 'grid gap-10 py-24 md:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] md:gap-14')}
    >
      <Reveal>
        <h2 id="exports" className={sectionTitle}>
          Take your work with you
        </h2>
      </Reveal>
      <Reveal delay={90}>
        <dl className="flex flex-col border-b border-line">
          {waysOut.map(([name, what]) => (
            <div
              key={name}
              className="grid gap-x-6 gap-y-1 border-t border-line py-4 sm:grid-cols-[12rem_minmax(0,1fr)]"
            >
              <dt className="font-display text-heading font-bold text-ink-strong">{name}</dt>
              <dd className="text-body text-ink-muted sm:pt-1">{what}</dd>
            </div>
          ))}
        </dl>
      </Reveal>
    </section>
  )
}

function Close() {
  return (
    <section aria-labelledby="start" className="bg-primary text-on-primary">
      <div className={cn(column, 'flex flex-col items-start gap-8 py-24')}>
        <h2 id="start" className="text-giant font-extrabold text-on-primary">
          Start with one page.
        </h2>
        <Link to="/register" className={buttonStyles({ variant: 'secondary', size: 'lg' })}>
          Create an account
        </Link>
      </div>
    </section>
  )
}

import { useState, type CSSProperties } from 'react'
import { Link } from 'react-router'
import {
  exploded,
  format,
  hub,
  keyboard,
  padlock,
  query,
  riffle,
  stack,
  terrain,
} from '@lucasmarkes/hairline'
import { CheckIcon, SparkleIcon } from '@/components/icons'
import { Logo } from '@/components/layout/logo'
import { buttonStyles } from '@/components/ui/button-styles'
import { Figure } from '@/components/ui/figure'
import { PRESENCE_COLORS } from '@/features/editor/presence'
import { cn } from '@/lib/cn'
import { useDocumentTitle } from '@/lib/document-title'
import { DraftToApproved } from './draft-to-approved'
import { Faq } from './faq'
import { FeatureCards } from './feature-cards'
import { PrdSheet } from './prd-sheet'
import { Reveal } from './reveal'
import { SampleBoard } from './sample-board'
import { ScrollFigure, type FigurePoint } from './scroll-figure'
import { ScrollWheel } from './scroll-wheel'
import { useScrollProgress } from './use-scroll-progress'
import { useSlowWheel } from './use-slow-wheel'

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
  'landing-link rounded-field px-2.5 py-1.5 text-ui text-ink-muted transition-colors duration-200 hover:text-ink-strong'

/** For the parts of the first screen: each arrives a moment after the one before. */
const after = (delay: number) => ({ '--delay': `${delay}ms` }) as CSSProperties

/** How far a layer moves while its section crosses the window: nearer things move more. */
const drift = (pixels: number): CSSProperties => ({
  translate: `0 calc((var(--p, 0.5) - 0.5) * ${-pixels}px)`,
})

/**
 * "/" for visitors who are not signed in (see RequireAuth): what CollabDocs is, shown with its
 * own pages. Everything said here is something the app does.
 *
 * A light page throughout: white, with a few sections on the softest warm white to give the
 * scroll a rhythm. Colour is kept to small things: coral for the action and the drawings, plum
 * for what is live, amber for what is marked.
 */
export default function LandingPage() {
  useDocumentTitle('Write documents together')
  useSlowWheel()

  return (
    <div className="landing-page min-h-svh bg-canvas">
      {/*
       * A white bar floating over the page. Only the bar itself takes clicks; the strip beside it
       * lets them through to the page.
       */}
      <header className="pointer-events-none fixed inset-x-0 top-3 z-30 px-3">
        <div className="pointer-events-auto mx-auto flex h-14 max-w-6xl items-center gap-6 rounded-full bg-canvas pr-2.5 pl-5 shadow-popover">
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
            {/* On a phone the first screen's own buttons say it; the bar keeps one. */}
            <Link to="/login" className={buttonStyles({ variant: 'ghost', className: 'max-sm:hidden' })}>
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
        <KindsStrip />
        <DraftToApproved />
        <Features />
        <Kinds />
        <Board />
        <UnderThePage />
        <Assistant />
        <HowItWorks />
        <Roles />
        <Exports />
        <Questions />
        <Close />
      </main>

      <Footer />
      <ScrollWheel />
    </div>
  )
}

/** The people at work in the page of the first screen. */
const writers = [
  { initial: 'P', color: PRESENCE_COLORS[1] },
  { initial: 'A', color: PRESENCE_COLORS[3] },
  { initial: 'M', color: PRESENCE_COLORS[5] },
]

function Hero() {
  const hero = useScrollProgress<HTMLElement>('through')

  return (
    // The first screen is dark from edge to edge, with the page lying on it as white paper.
    <section ref={hero} className="overflow-clip bg-night">
      <div
        className={cn(
          column,
          // Room at the top for the bar that floats over it.
          'grid items-center gap-14 pt-28 pb-24 lg:min-h-svh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-12 lg:pt-28 lg:pb-20',
        )}
      >
        <div className="on-ink flex flex-col items-start gap-7">
          <h1 className="text-giant font-extrabold">
            <span className="landing-line">
              <span>Write it together,</span>
            </span>
            <span className="landing-line">
              <span style={after(90)}>at the same time.</span>
            </span>
          </h1>
          <p className="landing-enter max-w-md text-body-lg text-ink-muted" style={after(220)}>
            One workspace for your team&apos;s documents, PRDs, roadmaps, papers, posts and resumes.
            Everyone edits the same page live.
          </p>
          <div className="landing-enter flex flex-wrap gap-3" style={after(320)}>
            <Link to="/register" className={buttonStyles({ size: 'lg' })}>
              Create an account
            </Link>
            <Link to="/login" className={buttonStyles({ variant: 'secondary', size: 'lg' })}>
              Log in
            </Link>
          </div>
        </div>

        {/* The page, and two small things lying nearer than it. */}
        <div className="landing-enter relative" style={after(200)}>
          <div style={drift(140)}>
            <PrdSheet step={0} className="lg:-rotate-1" />
          </div>
          <p
            aria-hidden="true"
            style={drift(260)}
            className="absolute -top-5 left-4 flex items-center gap-2.5 rounded-full bg-canvas py-1.5 pr-3.5 pl-1.5 text-small font-medium text-ink-strong shadow-popover select-none sm:-left-5"
          >
            <span className="flex -space-x-1.5">
              {writers.map(({ initial, color }) => (
                <span
                  key={initial}
                  className="flex size-6 items-center justify-center rounded-full text-micro font-semibold text-white ring-2 ring-canvas"
                  style={{ backgroundColor: color }}
                >
                  {initial}
                </span>
              ))}
            </span>
            3 people writing
          </p>
          <p
            aria-hidden="true"
            style={drift(40)}
            className="absolute right-6 -bottom-4 flex rotate-2 items-center gap-1.5 rounded-full bg-amber-wash px-3.5 py-1.5 text-small font-semibold text-amber-deep shadow-popover select-none"
          >
            <CheckIcon className="size-4" />
            Saved
          </p>
        </div>
      </div>
    </section>
  )
}

const kindNames = ['Documents', 'PRDs', 'Roadmaps', 'Research papers', 'Blog posts', 'Resumes']

/**
 * The six kinds between two fine lines, sliding past as the page scrolls, with a coral dot
 * between each. Decoration: the section on kinds, further down, says it.
 */
function KindsStrip() {
  const strip = useScrollProgress<HTMLDivElement>('through')

  return (
    <div
      ref={strip}
      aria-hidden="true"
      className="overflow-clip border-y border-line py-5 select-none md:py-6"
    >
      <p className="landing-strip flex w-max items-center gap-8 font-display text-hero font-extrabold whitespace-nowrap text-ink-strong md:gap-12 md:text-giant">
        {[...kindNames, ...kindNames].map((name, index) => (
          <span key={`${name}-${index}`} className="flex items-center gap-8 md:gap-12">
            {name}
            <span className="size-2.5 rounded-full bg-brand md:size-3.5" />
          </span>
        ))}
      </p>
    </div>
  )
}

function Features() {
  return (
    <section id="features" aria-labelledby="features-title" className={cn(column, anchored, 'py-24')}>
      {/* One large panel of the page's warm near-black, holding white cards and dark ones. */}
      <div className="rounded-panel bg-night p-5 shadow-sheet sm:p-8 md:p-12">
        <Reveal className="on-ink">
          <h2 id="features-title" className={cn(sectionTitle, 'max-w-2xl')}>
            Everything a team needs around the page
          </h2>
        </Reveal>
        <div className="mt-10">
          <FeatureCards />
        </div>
      </div>
    </section>
  )
}

/**
 * A real order: each step needs the one before it. Each is a dark block with a drawing that
 * answers the pointer.
 */
const firstSteps = [
  {
    title: 'Create a workspace',
    text: 'One place for a team, with its own folders, members and chat.',
    draw: exploded,
    drawing: 'A window opening into its layers',
  },
  {
    title: 'Invite your team',
    text: 'By email, each with a role: admin, editor or viewer.',
    draw: hub,
    drawing: 'Eight tiles joined to a hub',
  },
  {
    title: 'Pick a kind of document',
    text: 'Start writing, and everyone you invited can join in at once.',
    draw: riffle,
    drawing: 'A tray of cards, one of them standing up',
  },
]

function HowItWorks() {
  return (
    <section id="how" aria-labelledby="how-title" className={anchored}>
      <div className={cn(column, 'py-24')}>
        <Reveal>
          <h2 id="how-title" className={sectionTitle}>
            Three steps to your first shared page
          </h2>
        </Reveal>
        <ol className="mt-12 grid gap-4 md:grid-cols-3">
          {firstSteps.map(({ title, text, draw, drawing }, index) => (
            <li key={title}>
              <Reveal
                delay={index * 80}
                className="on-ink flex h-full flex-col gap-6 rounded-panel bg-desk p-6 sm:p-7"
              >
                <Figure draw={draw} label={drawing} />
                <div className="flex flex-col gap-3 border-t border-ink-strong/10 pt-6">
                  <span className="font-display text-hero font-extrabold text-primary">
                    {index + 1}
                  </span>
                  <h3 className="text-heading">{title}</h3>
                  <p className="text-body text-ink-muted">{text}</p>
                </div>
              </Reveal>
            </li>
          ))}
        </ol>
      </div>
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
        <Figure
          draw={query}
          label="A question mark that turns towards the pointer"
          className="mt-2 w-56 max-md:hidden"
        />
      </div>
      <Faq />
    </section>
  )
}

/** A list's name is strong; its links are quiet until the pointer is on them. */
const footerTitle = 'font-display text-body font-bold text-ink-strong'
const footerLink =
  'rounded-chip text-ui text-ink-muted underline decoration-transparent underline-offset-4 transition-colors duration-200 hover:text-ink-strong hover:decoration-brand'

/**
 * The lower half of the page's one dark closing block (the last call, above, is its upper half:
 * same ground, and no line between them). The brand and three lists of links, with room below for
 * the scroll wheel, which is the way back up.
 */
function Footer() {
  return (
    <footer className="on-ink bg-desk">
      <div className={column}>
        <div className="grid items-start gap-x-10 gap-y-12 pt-6 pb-28 sm:grid-cols-3 md:grid-cols-[minmax(0,4fr)_minmax(0,2fr)_minmax(0,2fr)_minmax(0,2fr)]">
          <div className="flex flex-col items-start gap-4 sm:col-span-3 md:col-span-1">
            <Logo />
            <p className="max-w-xs text-body text-ink-muted">
              Write, share and edit documents together, in real time.
            </p>
            <p className="text-small text-ink-faint">© 2026 CollabDocs</p>
          </div>
          <nav aria-label="Product" className="flex flex-col items-start gap-3">
            <p className={footerTitle}>Product</p>
            {places.map(({ href, label }) => (
              <a key={href} href={href} className={footerLink}>
                {label}
              </a>
            ))}
          </nav>
          <nav aria-label="Document types" className="flex flex-col items-start gap-3">
            <p className={footerTitle}>Document types</p>
            {kindNames.map((name) => (
              <a key={name} href="#kinds" className={footerLink}>
                {name}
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
      </div>
    </footer>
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

/** The six kinds, on the soft white: the list is the control, the dark sheet beside it the answer. */
function Kinds() {
  const [chosen, setChosen] = useState(0)
  const kind = kinds[chosen]

  return (
    <section id="kinds" aria-labelledby="kinds-title" className={cn(anchored, 'bg-surface-mist')}>
      <div className={cn(column, 'py-24')}>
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
                  // Pointing at a kind with the mouse is enough to open it; a tap or the keyboard
                  // does the same. A finger that only scrolls past does not.
                  onPointerEnter={(event) => {
                    if (event.pointerType === 'mouse') setChosen(index)
                  }}
                  onFocus={() => setChosen(index)}
                  onClick={() => setChosen(index)}
                  className={cn(
                    'flex w-full items-center justify-between gap-4 py-4 text-left font-display text-heading font-bold transition-colors duration-200 md:text-title',
                    index === chosen ? 'text-ink-strong' : 'text-ink-faint hover:text-ink-strong',
                  )}
                >
                  {name}
                  {/* A coral dot marks the one that is open. */}
                  <span
                    aria-hidden="true"
                    className={cn(
                      'size-2.5 shrink-0 rounded-full bg-brand transition-[scale,opacity] duration-300 ease-out',
                      index !== chosen && 'scale-50 opacity-0',
                    )}
                  />
                </button>
              </li>
            ))}
          </ul>
          {/*
           * The answer is the section's one dark block. Tall enough for any of the kinds on a wide
           * screen, so the page below stays put while the pointer runs over them.
           */}
          <div
            aria-live="polite"
            className="on-ink rounded-panel bg-desk p-7 shadow-sheet sm:p-10 md:min-h-112"
          >
            {/* Keyed by the kind, so choosing another brings its sheet in afresh. */}
            <div key={kind.name} className="animate-rise-in">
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
          Drag topics into order and pull a line from one to the next. A topic turns plum when
          someone starts it and green when it is done, for the whole team at once.
        </p>
      </Reveal>
    </section>
  )
}

/** What the product does underneath. Each has a drawing, and the way the scroll leads it. */
const underThePage: {
  title: string
  text: string
  draw: typeof keyboard
  drawing: string
  along: FigurePoint[]
}[] = [
  {
    title: 'Every keystroke reaches everyone',
    text: "What you type travels to each teammate's page as you type it. Nobody presses save, and nobody reloads.",
    draw: keyboard,
    drawing: 'A keyboard, its keys sinking as they are pressed',
    along: [[128, 150], [200, 118], [272, 150], [200, 206]],
  },
  {
    title: 'Two people, one sentence, no conflict',
    text: 'When two of you write in the same place at once, every page settles on the same text. Nothing is overwritten.',
    draw: format,
    drawing: 'Crooked lines of text snapping straight',
    along: [[290, 162], [199, 168], [135, 200]],
  },
  {
    title: 'Every version stays within reach',
    text: 'Save a version by name, open any old one, and restore it for the whole team.',
    draw: stack,
    drawing: 'A stack of pages, opened at one of them',
    along: [[200, 250], [200, 216], [200, 199]],
  },
  {
    title: 'Open only to the people you choose',
    text: 'A role covers the whole workspace. One document can still be opened wider, or kept to fewer people.',
    draw: padlock,
    drawing: 'A padlock opening',
    along: [[380, 300], [272, 150], [200, 160]],
  },
]

/**
 * Four things the product does out of sight, as a deck of dark cards: on a wide screen each
 * card stops near the top and the next one slides over it, a little lower, so the deck's edges
 * show. The scroll moves each drawing: it plays through its answer as its card
 * comes to rest.
 */
function UnderThePage() {
  return (
    <section aria-labelledby="under" className="bg-surface-mist">
      <div className={cn(column, 'py-24')}>
        <Reveal>
          <h2 id="under" className={cn(sectionTitle, 'max-w-2xl')}>
            What happens under the page
          </h2>
        </Reveal>
        <ul className="mt-12 flex flex-col gap-6">
          {underThePage.map(({ title, text, draw, drawing, along }, index) => (
            <li
              key={title}
              className="md:sticky"
              style={{ top: `calc(5.5rem + ${index} * 1.25rem)` }}
            >
              {/* The fine line round each card keeps the deck's edges apart, dark on dark. */}
              <article className="landing-deck-card on-ink grid items-center gap-8 rounded-panel p-7 shadow-sheet ring-1 ring-line-strong md:min-h-104 md:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] md:gap-14 md:px-12 md:py-10">
                <div className="flex flex-col gap-3">
                  <h3 className="text-title">{title}</h3>
                  <p className="max-w-md text-body-lg text-ink-muted">{text}</p>
                </div>
                <ScrollFigure
                  draw={draw}
                  label={drawing}
                  along={along}
                  className="mx-auto w-full max-w-md"
                />
              </article>
            </li>
          ))}
        </ul>
      </div>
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
          <p className="max-w-[85%] self-end rounded-card bg-surface-soft px-3.5 py-2 text-ink-strong">
            Shorten the problem section.
          </p>
          <div className="flex gap-2.5">
            <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-brand-wash text-brand-deep">
              <SparkleIcon className="size-3.5" />
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-3">
              <p>I reworded the first sentence. The change is marked in the text.</p>
              <div className="flex flex-col gap-2 rounded-card p-3.5 ring-1 ring-line ring-inset">
                <p className="font-medium text-ink-strong">1 reworded</p>
                <p>
                  <span className="edit-removed">
                    One in three shoppers leaves at the payment step.
                  </span>{' '}
                  <span className="edit-added">A third of shoppers leave at payment.</span>
                </p>
                <p className="flex gap-1.5">
                  <span className="rounded-full bg-primary px-3.5 py-1.5 font-medium text-on-primary">
                    Accept all
                  </span>
                  <span className="rounded-full px-3.5 py-1.5 font-medium text-ink-strong shadow-edge">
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
      <Reveal>
        <h2 id="roles" className={sectionTitle}>
          Who can do what
        </h2>
        <p className="mt-4 max-w-2xl text-body-lg text-ink-muted">
          Everyone in a workspace has a role. On a single document, a member can also be made a
          viewer, a commenter or an editor.
        </p>
      </Reveal>
      <Reveal delay={90}>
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
      </Reveal>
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

/** The ways out, as one dark panel near the end of the page. */
function Exports() {
  return (
    <section aria-labelledby="exports" className={cn(column, 'py-24')}>
      <div className="on-ink grid gap-10 rounded-panel bg-desk p-8 shadow-sheet md:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] md:gap-14 md:p-14">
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
                <dt className="font-display text-heading font-bold text-amber">{name}</dt>
                <dd className="text-body text-ink-muted sm:pt-1">{what}</dd>
              </div>
            ))}
          </dl>
        </Reveal>
      </div>
    </section>
  )
}

/**
 * The last call: the upper half of the page's one dark closing block (the footer is the lower
 * half). Large words and the buttons, and beside them a field of pillars to play with.
 */
function Close() {
  return (
    <section aria-labelledby="start" className="on-ink bg-desk">
      <div
        className={cn(
          column,
          'grid items-center gap-12 pt-24 pb-16 md:grid-cols-[minmax(0,6fr)_minmax(0,4fr)] md:pt-28',
        )}
      >
        <div className="flex flex-col items-start gap-8">
          <Reveal>
            <h2 id="start" className="text-giant font-extrabold">
              Start with one page.
            </h2>
          </Reveal>
          <Reveal delay={90} className="flex flex-wrap gap-3">
            <Link to="/register" className={buttonStyles({ size: 'lg' })}>
              Create an account
            </Link>
            <Link to="/login" className={buttonStyles({ variant: 'secondary', size: 'lg' })}>
              Log in
            </Link>
          </Reveal>
        </div>
        {/* The pillars rise under the pointer. */}
        <Figure
          draw={terrain}
          label="A field of pillars that rise under the pointer"
          className="mx-auto w-full max-w-sm max-md:hidden"
        />
      </div>
    </section>
  )
}

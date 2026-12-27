import type { ReactNode } from 'react'
import { drawer, lockers, loupe } from '@lucasmarkes/hairline'
import { DocumentIcon } from '@/components/icons'
import { Figure } from '@/components/ui/figure'
import { Tag } from '@/components/ui/tag'
import { cn } from '@/lib/cn'
import { Reveal } from './reveal'

interface Feature {
  title: string
  text: string
  /** How many of the grid's twelve columns it takes on a wide screen. */
  wide: string
  /** A warm near-black card instead of a white one: four of the seven. */
  dark?: boolean
  /** A piece of the app, or a drawing, that shows it. Decoration: not read out. */
  picture: ReactNode
}

const row = 'flex items-center gap-2.5 border-t border-line py-2.5 first:border-t-0'
/** A piece of paper lying on the stage. */
const paper = 'rounded-card bg-canvas shadow-popover'
/**
 * The ground a card's picture lies on: a step off the card's own colour, light or dark (the same
 * token, which a dark card redefines). A drawing's ground is set to match it.
 */
const stage = 'bg-surface-mist [--figure-ground:var(--color-surface-mist)]'
const drawing = 'mx-auto w-full max-w-64'

const features: Feature[] = [
  {
    title: 'Comments on the exact words',
    text: 'Select text, say what you think, and the conversation stays beside it until someone resolves it.',
    wide: 'lg:col-span-7',
    picture: (
      <div className="flex flex-col gap-3">
        <p className={cn(paper, '-rotate-1 p-4 text-body')}>
          The form asks for the same address twice and{' '}
          <span className="comment-highlight">hides the total until the last screen</span>.
        </p>
        <div className={cn(paper, 'rotate-1 self-end p-3')}>
          <p className="font-medium text-ink-strong">Arjun Mehta</p>
          <p>Do we know how many of them come back later?</p>
        </div>
      </div>
    ),
  },
  {
    title: 'Every version, kept',
    text: 'Save a version by name, look at any old one, and restore it for everyone.',
    wide: 'lg:col-span-5',
    dark: true,
    picture: (
      <ul className={cn(paper, 'flex flex-col px-4 py-1.5')}>
        <li className={row}>
          <span className="min-w-0 flex-1 truncate font-medium text-ink-strong">Approved version</span>
          <Tag tone="brand">Approved</Tag>
          <span className="font-mono text-caption text-ink-faint">v3</span>
        </li>
        <li className={row}>
          <span className="min-w-0 flex-1 truncate font-medium text-ink-strong">After the review</span>
          <span className="font-mono text-caption text-ink-faint">v2</span>
        </li>
        <li className={row}>
          <span className="min-w-0 flex-1 truncate font-medium text-ink-strong">First draft</span>
          <span className="font-mono text-caption text-ink-faint">v1</span>
        </li>
      </ul>
    ),
  },
  {
    title: 'Team chat beside the page',
    text: 'Talk to the whole workspace without leaving the document, and link the page you mean.',
    wide: 'lg:col-span-5',
    dark: true,
    picture: (
      <div className={cn(paper, 'flex rotate-1 flex-col gap-2 p-4')}>
        <p>
          <span className="font-semibold text-ink-strong">Priya</span> Can someone check the
          requirements before lunch?
        </p>
        <p className="inline-flex items-center gap-1.5 self-start rounded-chip bg-sky-wash px-2 py-1 font-medium text-sky-deep ring-1 ring-sky-line ring-inset">
          <DocumentIcon className="size-3.5" />
          Checkout redesign
        </p>
        <p>
          <span className="font-semibold text-ink-strong">Meera</span> On it.
        </p>
      </div>
    ),
  },
  {
    title: 'Sharing that fits each document',
    text: 'A workspace role covers everything. One document can still be opened wider, or kept to fewer people.',
    wide: 'lg:col-span-7',
    picture: (
      <Figure draw={lockers} label="A bank of lockers, one of them open" className={drawing} />
    ),
  },
  {
    title: 'Search every workspace',
    text: 'Find a document or folder by name, wherever it is.',
    wide: 'lg:col-span-4',
    dark: true,
    picture: (
      <Figure draw={loupe} label="A magnifying glass over a ruled sheet" className={drawing} />
    ),
  },
  {
    title: 'Folders and workspaces',
    text: 'Keep each team apart, and drag documents into the folders that suit you.',
    wide: 'lg:col-span-4',
    picture: (
      <Figure draw={drawer} label="A filing cabinet with one drawer open" className={drawing} />
    ),
  },
  {
    title: 'Told when it matters',
    text: 'A reply to your comment, a shared document or an invitation reaches your inbox in the app.',
    wide: 'lg:col-span-4',
    dark: true,
    picture: (
      <div className={cn(paper, 'flex -rotate-1 items-start gap-2.5 p-3.5')}>
        <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand" />
        <p>
          <span className="font-semibold text-ink-strong">Priya replied to your comment</span>
          <br />
          on Checkout redesign
        </p>
      </div>
    ),
  },
]

/**
 * What a team gets around the page: seven cards of two sizes. Each opens with a picture (a piece
 * of the app as white paper, or a line drawing that answers the pointer) and says what it is
 * below. They lie on a panel of the page's warm near-black: three are white and stand out (left,
 * right, then the middle, down the rows) and four are dark like the panel: light and dark of one
 * warm tone.
 */
export function FeatureCards() {
  return (
    <ul className="grid gap-4 lg:grid-cols-12">
      {features.map(({ title, text, wide, dark, picture }, index) => (
        <li key={title} className={wide}>
          <Reveal delay={(index % 3) * 80} className="h-full">
            <article
              className={cn(
                'flex h-full flex-col overflow-hidden rounded-panel shadow-stock transition-[translate,box-shadow] duration-300 ease-out hover:-translate-y-1 hover:shadow-sheet',
                // On the dark panel a dark card is a step lighter than it, with a fine edge.
                dark ? 'on-ink bg-canvas ring-1 ring-line-strong' : 'bg-canvas',
              )}
            >
              <div
                aria-hidden="true"
                className={cn(
                  'flex min-h-60 flex-1 flex-col justify-center p-6 text-small select-none sm:p-8',
                  stage,
                )}
              >
                {picture}
              </div>
              <div className="flex flex-col gap-2 p-6 sm:p-7">
                <h3 className="text-heading">{title}</h3>
                <p className="text-body text-ink-muted">{text}</p>
              </div>
            </article>
          </Reveal>
        </li>
      ))}
    </ul>
  )
}

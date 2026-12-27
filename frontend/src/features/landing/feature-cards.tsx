import type { ReactNode } from 'react'
import { DocumentIcon, FolderIcon, SearchIcon } from '@/components/icons'
import { Tag } from '@/components/ui/tag'
import { cn } from '@/lib/cn'
import { Reveal } from './reveal'

interface Feature {
  title: string
  text: string
  /** How many of the grid's twelve columns it takes on a wide screen. */
  wide: string
  /** The ground its sample lies on: a wash of one of the page's colours, or matte black. */
  stage: string
  /** A small piece of the app that shows it. Decoration: not read out. */
  sample: ReactNode
}

const row = 'flex items-center gap-2.5 border-t border-line py-2.5 first:border-t-0'
/** A piece of paper lying on the stage. */
const paper = 'rounded-card bg-canvas shadow-edge'

const features: Feature[] = [
  {
    title: 'Comments on the exact words',
    text: 'Select text, say what you think, and the conversation stays beside it until someone resolves it.',
    wide: 'lg:col-span-7',
    stage: 'bg-amber-wash',
    sample: (
      <div className="flex flex-col gap-3">
        <p className={cn(paper, 'p-4 text-body')}>
          The form asks for the same address twice and{' '}
          <span className="comment-highlight">hides the total until the last screen</span>.
        </p>
        <div className={cn(paper, 'self-end p-3 ring-2 ring-amber ring-inset')}>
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
    stage: 'bg-surface-soft',
    sample: (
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
    stage: 'bg-sky-wash',
    sample: (
      <div className={cn(paper, 'flex flex-col gap-2 p-4')}>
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
    stage: 'bg-surface-soft',
    sample: (
      <ul className={cn(paper, 'flex flex-col px-4 py-1.5')}>
        <li className={row}>
          <span className="min-w-0 flex-1 truncate font-medium text-ink-strong">Priya Nair</span>
          <Tag tone="brand">Owner</Tag>
          <Tag>Can do everything</Tag>
        </li>
        <li className={row}>
          <span className="min-w-0 flex-1 truncate font-medium text-ink-strong">Arjun Mehta</span>
          <Tag tone="cyan">Editor</Tag>
          <Tag>Can edit</Tag>
        </li>
        <li className={row}>
          <span className="min-w-0 flex-1 truncate font-medium text-ink-strong">Meera Iyer</span>
          <Tag>Viewer</Tag>
          <Tag tone="sky">Can comment here</Tag>
        </li>
      </ul>
    ),
  },
  {
    title: 'Search every workspace',
    text: 'Find a document or folder by name, wherever it is.',
    wide: 'lg:col-span-4',
    // The one black card: the search field lit on it, the found letters in highlighter yellow.
    stage: 'theme-ink bg-night',
    sample: (
      <div className="flex flex-col gap-3">
        <p className="flex h-10 items-center gap-2 rounded-field bg-canvas px-3 text-ink-strong ring-1 ring-line ring-inset">
          <SearchIcon className="size-4 text-ink-faint" />
          check
        </p>
        <p className="flex items-center gap-2 px-1">
          <DocumentIcon className="size-4 text-sky-deep" />
          <span className="font-medium text-ink-strong">
            <mark className="rounded-sm bg-amber px-0.5 text-night">Check</mark>out redesign
          </span>
        </p>
      </div>
    ),
  },
  {
    title: 'Folders and workspaces',
    text: 'Keep each team apart, and drag documents into the folders that suit you.',
    wide: 'lg:col-span-4',
    stage: 'bg-brand-wash',
    sample: (
      <ul className={cn(paper, 'flex flex-col gap-1.5 p-4')}>
        <li className="flex items-center gap-2 font-medium text-ink-strong">
          <FolderIcon className="size-4 text-amber-deep" />
          Launch
        </li>
        <li className="ml-6 flex items-center gap-2">
          <DocumentIcon className="size-4 text-sky-deep" />
          Checkout redesign
        </li>
        <li className="ml-6 flex items-center gap-2">
          <DocumentIcon className="size-4 text-sky-deep" />
          Launch plan
        </li>
      </ul>
    ),
  },
  {
    title: 'Told when it matters',
    text: 'A reply to your comment, a shared document or an invitation reaches your inbox in the app.',
    wide: 'lg:col-span-4',
    stage: 'bg-surface-soft',
    sample: (
      <div className={cn(paper, 'flex items-start gap-2.5 p-3.5')}>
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
 * What a team gets around the page: seven cards of two sizes. Each opens with a piece of the app
 * on its own ground, and says what it is below.
 */
export function FeatureCards() {
  return (
    <ul className="grid gap-4 lg:grid-cols-12">
      {features.map(({ title, text, wide, stage, sample }, index) => (
        <li key={title} className={wide}>
          <Reveal delay={(index % 3) * 80} className="h-full">
            <article className="flex h-full flex-col overflow-hidden rounded-panel bg-canvas shadow-edge transition-[translate,box-shadow] duration-300 ease-out hover:-translate-y-1 hover:shadow-sheet">
              <div
                aria-hidden="true"
                className={cn(
                  'flex min-h-48 flex-1 flex-col justify-center p-6 text-small select-none sm:p-8',
                  stage,
                )}
              >
                {sample}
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

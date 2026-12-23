import type { ReactNode } from 'react'
import {
  BellIcon,
  ChatIcon,
  CommentIcon,
  DocumentIcon,
  FolderIcon,
  HistoryIcon,
  SearchIcon,
  UsersIcon,
} from '@/components/icons'
import { Tag } from '@/components/ui/tag'
import { cn } from '@/lib/cn'
import { Reveal } from './reveal'

interface Feature {
  title: string
  text: string
  icon: ReactNode
  /** Coral for what tells you something is new; teal for the rest. */
  warm?: boolean
  /** How many of the grid's twelve columns it takes on a wide screen. */
  wide: string
  /** A small piece of the app that shows it. Decoration: not read out. */
  sample: ReactNode
}

const row = 'flex items-center gap-2.5 border-t border-line py-2.5 first:border-t-0'

const features: Feature[] = [
  {
    title: 'Comments on the exact words',
    text: 'Select text, say what you think, and the conversation stays beside it until someone resolves it.',
    icon: <CommentIcon className="size-5" />,
    wide: 'lg:col-span-7',
    sample: (
      <div className="flex flex-col gap-3">
        <p className="text-body">
          The form asks for the same address twice and{' '}
          <span className="comment-highlight">hides the total until the last screen</span>.
        </p>
        <div className="self-end rounded-card p-3 ring-2 ring-amber ring-inset">
          <p className="font-medium text-ink-strong">Arjun Mehta</p>
          <p>Do we know how many of them come back later?</p>
        </div>
      </div>
    ),
  },
  {
    title: 'Every version, kept',
    text: 'Save a version by name, look at any old one, and restore it for everyone.',
    icon: <HistoryIcon className="size-5" />,
    wide: 'lg:col-span-5',
    sample: (
      <ul className="flex flex-col">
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
    icon: <ChatIcon className="size-5" />,
    wide: 'lg:col-span-5',
    sample: (
      <div className="flex flex-col gap-2">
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
    icon: <UsersIcon className="size-5" />,
    wide: 'lg:col-span-7',
    sample: (
      <ul className="flex flex-col">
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
    icon: <SearchIcon className="size-5" />,
    wide: 'lg:col-span-4',
    sample: (
      <div className="flex flex-col gap-2">
        <p className="flex h-9 items-center gap-2 rounded-field px-2.5 text-ink-strong ring-1 ring-line ring-inset">
          <SearchIcon className="size-4 text-ink-faint" />
          check
        </p>
        <p className="flex items-center gap-2 px-1">
          <DocumentIcon className="size-4 text-sky-deep" />
          <span className="font-medium text-ink-strong">
            <mark className="rounded-sm bg-amber-wash px-0.5 text-ink-strong">Check</mark>out redesign
          </span>
        </p>
      </div>
    ),
  },
  {
    title: 'Folders and workspaces',
    text: 'Keep each team apart, and drag documents into the folders that suit you.',
    icon: <FolderIcon className="size-5" />,
    warm: true,
    wide: 'lg:col-span-4',
    sample: (
      <ul className="flex flex-col gap-1.5">
        <li className="flex items-center gap-2 font-medium text-ink-strong">
          <FolderIcon className="size-4 text-brand-deep" />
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
    icon: <BellIcon className="size-5" />,
    warm: true,
    wide: 'lg:col-span-4',
    sample: (
      <div className="flex items-start gap-2.5 rounded-field bg-brand-wash/60 p-2.5">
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

/** What a team gets around the page: seven cards of two sizes, each with a piece of the app. */
export function FeatureCards() {
  return (
    <ul className="grid gap-4 lg:grid-cols-12">
      {features.map(({ title, text, icon, warm, wide, sample }, index) => (
        <li key={title} className={wide}>
          <Reveal delay={(index % 3) * 80} className="h-full">
            <article className="flex h-full flex-col gap-5 rounded-panel bg-canvas p-6 shadow-edge sm:p-7">
              <div className="flex flex-col gap-3">
                <span
                  className={cn(
                    'flex size-10 items-center justify-center rounded-card',
                    warm ? 'bg-brand-wash text-brand-deep' : 'bg-sky-wash text-sky-deep',
                  )}
                >
                  {icon}
                </span>
                <h3 className="text-heading">{title}</h3>
                <p className="text-body text-ink-muted">{text}</p>
              </div>
              <div
                aria-hidden="true"
                className="mt-auto rounded-card bg-surface-mist p-4 text-small select-none"
              >
                {sample}
              </div>
            </article>
          </Reveal>
        </li>
      ))}
    </ul>
  )
}

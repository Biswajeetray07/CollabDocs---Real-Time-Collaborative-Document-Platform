import { Link, Outlet } from 'react-router'
import { stampStyles } from '@/components/ui/band-styles'
import { Tag } from '@/components/ui/tag'
import type { Tone } from '@/components/ui/tone'
import { presenceColor } from '@/features/editor/presence'
import { Logo } from './logo'

/**
 * Login, register, verification, password reset and invitation pages: the form on a white
 * sheet, and beside it (on wide screens) what the product is, shown with one of its own pages.
 */
export function AuthLayout() {
  return (
    <div className="grid min-h-svh lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* The softest warm white, with the sample page lying on it as white paper. */}
      <aside className="hidden flex-col justify-between gap-10 border-r border-line bg-surface-soft p-12 lg:flex">
        <Link to="/" className="self-start rounded-field" aria-label="CollabDocs home">
          <Logo />
        </Link>
        <SamplePage />
        <div className="flex max-w-md flex-col gap-3">
          <p className="font-display text-hero font-extrabold text-ink-strong">
            Write it together, at the same time.
          </p>
          <p className="text-body text-ink-muted">
            Documents, PRDs, roadmaps, research papers, blog posts and resumes, each with its own
            tools.
          </p>
        </div>
      </aside>

      <div className="flex flex-col desk">
        <header className="px-6 py-6 lg:hidden">
          <Link to="/" className="rounded-field" aria-label="CollabDocs home">
            <Logo />
          </Link>
        </header>

        <main className="flex flex-1 items-start justify-center px-4 pt-6 pb-16 sm:pt-12 lg:items-center lg:py-12">
          <div className="w-full max-w-110 animate-rise-in rounded-panel bg-canvas p-7 shadow-sheet sm:p-10">
            <Outlet />
          </div>
        </main>

        <footer className="px-6 pb-8 text-center text-caption text-ink-muted lg:hidden">
          Write, share and edit documents together, in real time.
        </footer>
      </div>
    </div>
  )
}

const requirements: { id: string; text: string; status: string; tone: Tone }[] = [
  { id: 'R1', text: 'The total is visible on every step', status: 'Done', tone: 'cyan' },
  { id: 'R2', text: 'The delivery address fills the billing address', status: 'In progress', tone: 'sky' },
  { id: 'R3', text: 'Pay without creating an account', status: 'To do', tone: 'grey' },
]

/** A small PRD as the app shows it: approved, with a teammate at work in it. Decoration only. */
function SamplePage() {
  const teammate = presenceColor('sample-teammate')

  return (
    <div
      aria-hidden="true"
      className="mx-auto w-full max-w-sm -rotate-2 rounded-card bg-canvas p-6 text-ink shadow-dialog select-none"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <p className="font-display text-heading font-bold text-ink-strong">Checkout redesign</p>
          <p className="text-small text-ink-muted">Owner: Priya Nair</p>
        </div>
        <p className={stampStyles}>Approved</p>
      </div>
      <ul className="mt-5 flex flex-col text-small">
        {requirements.map(({ id, text, status, tone }, index) => (
          <li key={id} className="flex items-baseline gap-3 border-t border-line py-2.5">
            <span className="font-mono text-caption text-ink-muted">{id}</span>
            <span className="min-w-0 flex-1">
              {text}
              {index === 1 && (
                <span className="relative ml-px border-l-2" style={{ borderColor: teammate }}>
                  <span
                    className="absolute bottom-full -left-0.5 rounded-chip px-1.5 text-micro font-semibold whitespace-nowrap text-white"
                    style={{ backgroundColor: teammate }}
                  >
                    Arjun
                  </span>
                </span>
              )}
            </span>
            <Tag tone={tone}>{status}</Tag>
          </li>
        ))}
      </ul>
    </div>
  )
}

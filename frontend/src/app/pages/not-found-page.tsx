import { Link } from 'react-router'
import { query } from '@lucasmarkes/hairline'
import { Logo } from '@/components/layout/logo'
import { buttonStyles } from '@/components/ui/button-styles'
import { Figure } from '@/components/ui/figure'
import { useDocumentTitle } from '@/lib/document-title'

/** On matte black: a question mark that turns to look at the pointer. */
export default function NotFoundPage() {
  useDocumentTitle('Page not found')

  return (
    <div className="theme-ink flex min-h-svh flex-col bg-desk">
      <header className="px-6 py-6">
        <Link to="/" className="rounded-field" aria-label="CollabDocs home">
          <Logo />
        </Link>
      </header>
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 pb-20 text-center">
        <Figure
          draw={query}
          label="A question mark that turns towards the pointer"
          lit="var(--color-brand)"
          className="w-72 max-w-full"
        />
        <div className="flex max-w-sm flex-col gap-2">
          <h1 className="text-display">Page not found</h1>
          <p className="text-body text-ink-muted">
            This page doesn&apos;t exist, or the link you followed is out of date.
          </p>
        </div>
        <Link to="/" className={buttonStyles({ size: 'lg' })}>
          Go home
        </Link>
      </main>
    </div>
  )
}

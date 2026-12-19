import { Link } from 'react-router'
import { LogoMark } from '@/components/layout/logo'
import { buttonStyles } from '@/components/ui/button-styles'
import { useDocumentTitle } from '@/lib/document-title'

export default function NotFoundPage() {
  useDocumentTitle('Page not found')

  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-5 px-6 text-center">
      <LogoMark className="size-10" />
      <div className="flex max-w-sm flex-col gap-2">
        <p className="font-mono text-caption tracking-widest text-ink-faint uppercase">404</p>
        <h1 className="text-title">Page not found</h1>
        <p className="text-body text-ink-muted">
          This page doesn't exist, or the link you followed is out of date.
        </p>
      </div>
      <Link to="/" className={buttonStyles({ variant: 'primary' })}>
        Go home
      </Link>
    </div>
  )
}

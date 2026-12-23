import { isRouteErrorResponse, Link, useRouteError } from 'react-router'
import { RefreshIcon } from '@/components/icons'
import { LogoMark } from '@/components/layout/logo'
import { Button } from '@/components/ui/button'
import { buttonStyles } from '@/components/ui/button-styles'
import { useDocumentTitle } from '@/lib/document-title'
import { isStaleChunkError } from './stale-chunk'

/**
 * Last-resort screen for errors thrown while rendering or loading a page outside the app shell
 * (or by the shell itself). Pages inside the shell have their own (page-error.tsx).
 */
export function RouteErrorPage() {
  const error = useRouteError()

  let title = 'Something went wrong'
  let description = 'An unexpected error stopped this page from loading.'

  if (isStaleChunkError(error)) {
    title = 'A new version is available'
    description = 'CollabDocs was updated while this tab was open. Reload to continue.'
  } else if (isRouteErrorResponse(error) && error.status === 404) {
    title = 'Page not found'
    description = "This page doesn't exist or has moved."
  }

  useDocumentTitle(title)
  if (import.meta.env.DEV) console.error(error)

  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-5 px-6 text-center desk">
      <LogoMark className="size-10" />
      <div className="flex max-w-sm flex-col gap-2">
        <h1 className="text-title">{title}</h1>
        <p className="text-body text-ink-muted">{description}</p>
      </div>
      <div className="flex gap-2">
        <Button
          variant="primary"
          onClick={() => window.location.reload()}
          icon={<RefreshIcon className="size-4" />}
        >
          Reload
        </Button>
        <Link to="/" reloadDocument className={buttonStyles({ variant: 'secondary' })}>
          Go home
        </Link>
      </div>
    </div>
  )
}

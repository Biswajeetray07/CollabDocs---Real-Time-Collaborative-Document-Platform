import { Link, useLocation, useNavigate, useParams, useRouteError } from 'react-router'
import { RefreshIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { buttonStyles } from '@/components/ui/button-styles'
import { useDocumentTitle } from '@/lib/document-title'
import { isStaleChunkError } from './stale-chunk'

/**
 * A page inside the app shell crashed: shown in the page's place, so the navigation, top bar
 * and panels stay usable. Trying again (or going anywhere) clears it.
 */
export function PageError() {
  const error = useRouteError()
  const navigate = useNavigate()
  const location = useLocation()
  const workspaceId = useParams().workspaceId
  const stale = isStaleChunkError(error)
  useDocumentTitle(stale ? 'New version available' : 'Something went wrong')

  if (import.meta.env.DEV) console.error(error)

  return (
    <div
      role="alert"
      className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center"
    >
      <p className="font-mono text-caption tracking-widest text-ink-faint uppercase">
        {stale ? 'Update' : 'Something went wrong'}
      </p>
      <h1 className="text-title">
        {stale ? 'A new version is available' : 'This page hit a problem'}
      </h1>
      <p className="text-body text-ink-muted">
        {stale
          ? 'CollabDocs was updated while this tab was open. Reload to continue.'
          : 'Nothing you saved was lost. Try again, or go somewhere else and come back.'}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        {stale ? (
          <Button
            variant="primary"
            icon={<RefreshIcon className="size-4" />}
            onClick={() => window.location.reload()}
          >
            Reload
          </Button>
        ) : (
          <Button
            variant="primary"
            icon={<RefreshIcon className="size-4" />}
            // A new navigation to the same address clears the error and draws the page again.
            onClick={() => void navigate(location, { replace: true, state: location.state })}
          >
            Try again
          </Button>
        )}
        <Link
          to={workspaceId ? `/w/${workspaceId}` : '/'}
          className={buttonStyles({ variant: 'secondary' })}
        >
          {workspaceId ? 'Go to the overview' : 'Go home'}
        </Link>
      </div>
    </div>
  )
}

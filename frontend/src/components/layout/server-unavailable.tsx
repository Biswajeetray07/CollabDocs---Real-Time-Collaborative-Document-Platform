import { RefreshIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { getErrorMessage } from '@/lib/api/api-error'
import { LogoMark } from './logo'

interface ServerUnavailableProps {
  error: unknown
  onRetry: () => void
  retrying?: boolean
}

/**
 * Shown when the session could not be restored for a temporary reason (server down, network).
 * The user is not logged out: retrying usually brings them straight back in.
 */
export function ServerUnavailable({ error, onRetry, retrying = false }: ServerUnavailableProps) {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-5 px-6 text-center">
      <LogoMark className="size-10" />
      <div className="flex max-w-sm flex-col gap-2">
        <h1 className="text-heading">We can't reach CollabDocs</h1>
        <p className="text-body text-ink-muted">{getErrorMessage(error)}</p>
      </div>
      <Button
        variant="secondary"
        onClick={onRetry}
        loading={retrying}
        icon={<RefreshIcon className="size-4" />}
      >
        Try again
      </Button>
    </div>
  )
}

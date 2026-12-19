import { RefreshIcon } from '@/components/icons'
import { getErrorMessage } from '@/lib/api/api-error'
import { Button } from './button'
import { Notice } from './notice'

interface QueryErrorProps {
  /** What failed to load, e.g. "your workspaces". */
  what: string
  error: unknown
  onRetry: () => void
  retrying?: boolean
  className?: string
}

/** A list or page that could not load: the reason and a retry button. */
export function QueryError({ what, error, onRetry, retrying = false, className }: QueryErrorProps) {
  return (
    <div className={className}>
      <Notice tone="error" title={`Couldn't load ${what}`}>
        <div className="flex flex-col items-start gap-3">
          <span>{getErrorMessage(error)}</span>
          <Button
            variant="secondary"
            size="sm"
            loading={retrying}
            icon={<RefreshIcon className="size-3.5" />}
            onClick={onRetry}
          >
            Try again
          </Button>
        </div>
      </Notice>
    </div>
  )
}

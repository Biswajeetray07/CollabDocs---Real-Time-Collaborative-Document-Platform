import { Link } from 'react-router'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { Tile, TileBody } from '@/components/ui/tile'
import { useActivityPreview } from '../queries'
import { ActivityList } from './activity-list'

/** Overview tile: the latest few events, which scroll inside it, and a link to the whole feed. */
export function ActivityPreview({
  workspaceId,
  className,
}: {
  workspaceId: string
  className?: string
}) {
  const activity = useActivityPreview(workspaceId)
  const events = activity.data?.items ?? []

  return (
    <Tile
      title="Activity"
      className={className}
      action={
        events.length > 0 && (
          <Link
            to="activity"
            className="rounded-chip text-small font-medium whitespace-nowrap text-ink-strong underline decoration-sky decoration-[1.5px] underline-offset-4 hover:decoration-sky-deep"
          >
            View all
          </Link>
        )
      }
    >
      {activity.isPending ? (
        <div className="flex justify-center py-6 text-ink-faint">
          <Spinner className="size-5" label="Loading activity" />
        </div>
      ) : activity.isError && events.length === 0 ? (
        <QueryError
          what="the activity"
          error={activity.error}
          onRetry={() => void activity.refetch()}
          retrying={activity.isFetching}
          className="px-4 pb-4"
        />
      ) : events.length === 0 ? (
        <p className="px-4 pb-4 text-small text-ink-muted">
          Nothing yet. New documents, comments, versions and members show up here.
        </p>
      ) : (
        <TileBody>
          <div className="px-2 py-3">
            <ActivityList events={events} workspaceId={workspaceId} surface="canvas" />
          </div>
        </TileBody>
      )}
    </Tile>
  )
}

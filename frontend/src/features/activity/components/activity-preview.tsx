import { Link } from 'react-router'
import { Eyebrow } from '@/components/ui/eyebrow'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { useActivityPreview } from '../queries'
import { ActivityList } from './activity-list'

/** Overview card: the latest few events and a link to the whole feed. */
export function ActivityPreview({ workspaceId }: { workspaceId: string }) {
  const activity = useActivityPreview(workspaceId)
  const events = activity.data?.items ?? []

  return (
    <section className="flex min-w-0 flex-col gap-3 rounded-card bg-canvas p-5 shadow-edge">
      <div className="flex items-center justify-between gap-3">
        <Eyebrow>Activity</Eyebrow>
        {events.length > 0 && (
          <Link
            to="activity"
            className="rounded-chip text-small font-medium whitespace-nowrap text-ink-strong underline decoration-sky decoration-[1.5px] underline-offset-4 hover:decoration-sky-deep"
          >
            View all
          </Link>
        )}
      </div>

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
        />
      ) : events.length === 0 ? (
        <p className="text-small text-ink-muted">
          Nothing yet. New documents, comments, versions and members show up here.
        </p>
      ) : (
        <div className="-mx-2">
          <ActivityList events={events} workspaceId={workspaceId} surface="canvas" />
        </div>
      )}
    </section>
  )
}

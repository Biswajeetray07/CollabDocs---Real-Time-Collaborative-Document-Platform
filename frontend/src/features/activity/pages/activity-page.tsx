import { useMemo } from 'react'
import { HistoryIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Eyebrow } from '@/components/ui/eyebrow'
import { QueryError } from '@/components/ui/query-error'
import { PageSpinner } from '@/components/ui/spinner'
import { useCurrentWorkspace } from '@/features/workspaces/queries'
import { useDocumentTitle } from '@/lib/document-title'
import { ActivityList } from '../components/activity-list'
import { useActivityFeed } from '../queries'

/** /w/:workspaceId/activity: everything that happened in the workspace, newest first. */
export default function ActivityPage() {
  const workspace = useCurrentWorkspace()
  useDocumentTitle('Activity', workspace.name)
  const feed = useActivityFeed(workspace.id)
  const pages = feed.data?.pages
  const events = useMemo(() => pages?.flatMap((page) => page.items) ?? [], [pages])

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-8">
      <div className="flex min-w-0 flex-col gap-2">
        <Eyebrow tone="sky">{workspace.name}</Eyebrow>
        <h1 className="text-title">Activity</h1>
        <p className="text-small text-ink-muted">
          What changed in this workspace, and who changed it.
        </p>
      </div>

      {feed.isPending ? (
        <PageSpinner label="Loading activity" />
      ) : feed.isError && events.length === 0 ? (
        <QueryError
          what="the activity"
          error={feed.error}
          onRetry={() => void feed.refetch()}
          retrying={feed.isFetching}
        />
      ) : events.length === 0 ? (
        <EmptyState
          icon={<HistoryIcon className="size-5" />}
          title="Nothing has happened yet"
          description="New documents and folders, comments, saved versions and member changes show up here."
        />
      ) : (
        <div className="flex flex-col gap-4">
          <ActivityList events={events} workspaceId={workspace.id} surface="canvas" />
          {feed.hasNextPage && (
            <div className="flex justify-center">
              <Button
                variant="secondary"
                size="sm"
                loading={feed.isFetchingNextPage}
                onClick={() => void feed.fetchNextPage()}
              >
                Show older
              </Button>
            </div>
          )}
          {feed.isFetchNextPageError && (
            <p role="alert" className="text-center text-small text-coral-deep">
              Couldn&apos;t load older activity. Try again.
            </p>
          )}
        </div>
      )}
    </div>
  )
}

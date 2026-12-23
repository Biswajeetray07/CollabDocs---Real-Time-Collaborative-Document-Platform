import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { Eyebrow } from '@/components/ui/eyebrow'
import { Tag } from '@/components/ui/tag'
import { DocumentTypeIcon } from '@/features/documents/components/document-type-icon'
import { documentUrl } from '@/features/documents/paths'
import { useWorkspaces } from '@/features/workspaces/queries'
import { formatShortDate } from '@/lib/format'
import { accessLabels, accessTones } from '../labels'
import { useSharedWithMe } from '../queries'
import type { SharedDocument } from '../types'

/**
 * Home: documents someone gave you a permission on just for that document, newest first.
 * Hidden while empty or when it fails to load, like the other shortcuts on Home.
 */
export function SharedWithYou() {
  const shared = useSharedWithMe()
  // Already loaded by Home; only used to name the workspace on each card.
  const workspaces = useWorkspaces()

  const documents = shared.data?.pages.flatMap((page) => page.documents) ?? []
  if (documents.length === 0) return null

  const workspaceNames = new Map(workspaces.data?.map((w) => [w.id, w.name]))

  return (
    <section className="flex flex-col gap-3">
      <Eyebrow>Shared with you</Eyebrow>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {documents.map((document) => (
          <li key={`${document.workspaceId}:${document.documentId}`}>
            <SharedCard
              document={document}
              workspaceName={workspaceNames.get(document.workspaceId)}
            />
          </li>
        ))}
      </ul>
      {shared.hasNextPage && (
        <div>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void shared.fetchNextPage()}
            loading={shared.isFetchingNextPage}
          >
            Show more
          </Button>
        </div>
      )}
    </section>
  )
}

function SharedCard({
  document,
  workspaceName,
}: {
  document: SharedDocument
  workspaceName: string | undefined
}) {
  const sharer = document.sharedBy ? document.sharedBy.name || document.sharedBy.email : null

  return (
    <Link
      to={documentUrl(document.workspaceId, document.documentId)}
      className="flex h-full items-start gap-3 rounded-card bg-canvas p-3 ring-1 ring-line-soft ring-inset transition-shadow hover:ring-line-strong"
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-field bg-cyan-wash text-cyan-deep">
        <DocumentTypeIcon type={document.type} className="size-4" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1">
        <span className="truncate text-ui font-medium text-ink-strong">{document.name}</span>
        {workspaceName && (
          <span className="truncate text-caption text-ink-muted">{workspaceName}</span>
        )}
        <span className="truncate text-caption text-ink-muted">
          {sharer ? `Shared by ${sharer}` : 'Shared with you'}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          <Tag tone={accessTones[document.permission]}>{accessLabels[document.permission]}</Tag>
          <span className="font-mono text-caption text-ink-faint">
            {formatShortDate(document.sharedAt)}
          </span>
        </span>
      </span>
    </Link>
  )
}

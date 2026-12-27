import { Link } from 'react-router'
import { Eyebrow } from '@/components/ui/eyebrow'
import { Tile } from '@/components/ui/tile'
import { cn } from '@/lib/cn'
import { formatShortDate } from '@/lib/format'
import { documentUrl } from '../paths'
import { useRecentDocuments } from '../queries'
import type { RecentDocument } from '../types'
import { DocumentTypeIcon } from './document-type-icon'

/** At most this many, so the rows of three are full: one row on an overview, two on Home. */
const IN_WORKSPACE = 3
const ON_HOME = 6

/**
 * Home: documents you opened lately, across workspaces. Hidden until there is at least one (and
 * when it fails to load: it is a shortcut, not something to block the page on).
 */
export function RecentDocuments() {
  const documents = useRecentDocuments().data?.slice(0, ON_HOME) ?? []
  if (documents.length === 0) return null

  return (
    <section className="flex flex-col gap-3">
      <Eyebrow>Recently opened</Eyebrow>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {documents.map((document) => (
          <li key={document.id}>
            <RecentLink
              document={document}
              showWorkspace
              className="bg-canvas p-4 shadow-edge transition-[translate,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-stock"
            />
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Overview tile: the last few documents you opened in this workspace, side by side. */
export function RecentTile({
  workspaceId,
  className,
}: {
  workspaceId: string
  className?: string
}) {
  const recent = useRecentDocuments()
  const documents = (recent.data ?? [])
    .filter((document) => document.workspaceId === workspaceId)
    .slice(0, IN_WORKSPACE)

  return (
    <Tile title="Recently opened here" className={className}>
      {documents.length > 0 ? (
        <ul className="grid flex-1 gap-3 px-4 pb-4 sm:grid-cols-3">
          {documents.map((document) => (
            <li key={document.id} className="min-w-0">
              <RecentLink
                document={document}
                className="bg-surface-soft p-3 transition-colors hover:bg-sky-wash"
              />
            </li>
          ))}
        </ul>
      ) : (
        !recent.isPending && (
          <p className="px-4 pb-4 text-small text-ink-muted">Documents you open show up here.</p>
        )
      )}
    </Tile>
  )
}

function RecentLink({
  document,
  showWorkspace = false,
  className,
}: {
  document: RecentDocument
  showWorkspace?: boolean
  className: string
}) {
  return (
    <Link
      to={documentUrl(document.workspaceId, document.id)}
      className={cn('flex h-full items-start gap-3 rounded-card', className)}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-field bg-sky-wash text-sky-deep">
        <DocumentTypeIcon type={document.type} className="size-4" />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate text-ui font-medium text-ink-strong">{document.name}</span>
        {showWorkspace && (
          <span className="truncate text-caption text-ink-muted">{document.workspaceName}</span>
        )}
        <span className="truncate text-caption text-ink-faint">
          Opened {formatShortDate(document.lastOpenedAt)}
        </span>
      </span>
    </Link>
  )
}

import { Link } from 'react-router'
import { Eyebrow } from '@/components/ui/eyebrow'
import { formatShortDate } from '@/lib/format'
import { documentUrl } from '../paths'
import { useRecentDocuments } from '../queries'
import { DocumentTypeIcon } from './document-type-icon'

/** At most this many on a workspace's overview (one row). */
const IN_WORKSPACE = 4

/**
 * Documents you opened lately: across workspaces on Home, or one workspace's on its overview
 * (`workspaceId`). Hidden until there is at least one (and when it fails to load: it is a
 * shortcut, not something to block the page on).
 */
export function RecentDocuments({ workspaceId }: { workspaceId?: string }) {
  const recent = useRecentDocuments()
  const documents = workspaceId
    ? (recent.data ?? []).filter((d) => d.workspaceId === workspaceId).slice(0, IN_WORKSPACE)
    : (recent.data ?? [])
  if (documents.length === 0) return null

  return (
    <section className="flex flex-col gap-3">
      <Eyebrow>{workspaceId ? 'Recently opened here' : 'Recently opened'}</Eyebrow>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {documents.map((document) => (
          <li key={document.id}>
            <Link
              to={documentUrl(document.workspaceId, document.id)}
              className="flex h-full items-start gap-3 rounded-card bg-canvas p-3 ring-1 ring-line-soft ring-inset transition-shadow hover:ring-line-strong"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-field bg-sky-wash text-sky-deep">
                <DocumentTypeIcon type={document.type} className="size-4" />
              </span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="truncate text-ui font-medium text-ink-strong">
                  {document.name}
                </span>
                {!workspaceId && (
                  <span className="truncate text-caption text-ink-muted">
                    {document.workspaceName}
                  </span>
                )}
                <span className="font-mono text-caption text-ink-faint">
                  Opened {formatShortDate(document.lastOpenedAt)}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  )
}

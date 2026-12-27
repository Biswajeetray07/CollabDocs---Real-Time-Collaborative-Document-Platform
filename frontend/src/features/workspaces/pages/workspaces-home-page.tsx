import { useState } from 'react'
import { Link } from 'react-router'
import { drawer } from '@lucasmarkes/hairline'
import { PlusIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { EmptyState } from '@/components/ui/empty-state'
import { Eyebrow } from '@/components/ui/eyebrow'
import { Figure } from '@/components/ui/figure'
import { QueryError } from '@/components/ui/query-error'
import { PageSpinner } from '@/components/ui/spinner'
import { useCurrentUser } from '@/features/auth/session'
import { RecentDocuments } from '@/features/documents/components/recent-documents'
import { ReceivedInvitations } from '@/features/members/components/received-invitations'
import { SharedWithYou } from '@/features/sharing/components/shared-with-you'
import { cn } from '@/lib/cn'
import { useDocumentTitle } from '@/lib/document-title'
import { formatDate } from '@/lib/format'
import { useMinute } from '@/lib/use-now'
import { CreateWorkspaceDialog } from '../components/create-workspace-dialog'
import { RoleTag } from '../components/role-tag'
import { useWorkspaces } from '../queries'
import type { Workspace } from '../types'
import { workspaceMarkColor } from '../workspace-mark'

/** An account's first day: "Welcome", not yet "Welcome back". */
const NEW_FOR_MS = 24 * 60 * 60_000

/** "/": every workspace you belong to. */
export default function WorkspacesHomePage() {
  const user = useCurrentUser()
  const workspaces = useWorkspaces()
  const [creating, setCreating] = useState(false)
  const firstName = user.name?.trim().split(/\s+/)[0]
  const isNew = useMinute() - Date.parse(user.createdAt) < NEW_FOR_MS
  const greeting = isNew ? 'Welcome' : 'Welcome back'
  useDocumentTitle('Your workspaces')

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-title">
          {firstName ? `${greeting}, ${firstName}` : greeting}
        </h1>
        {workspaces.data && workspaces.data.length > 0 && (
          <Button icon={<PlusIcon className="size-4" />} onClick={() => setCreating(true)}>
            New workspace
          </Button>
        )}
      </div>

      <ReceivedInvitations />

      <RecentDocuments />

      <SharedWithYou />

      {workspaces.isPending ? (
        <PageSpinner label="Loading your workspaces" />
      ) : workspaces.isError ? (
        <QueryError
          what="your workspaces"
          error={workspaces.error}
          onRetry={() => void workspaces.refetch()}
          retrying={workspaces.isFetching}
        />
      ) : workspaces.data.length === 0 ? (
        <EmptyState
          // The card is white paper, so the drawing's ground is too.
          figure={
            <Figure
              draw={drawer}
              label="A filing cabinet with an empty drawer"
              lit="var(--color-sky)"
              className="w-64 max-w-full [--figure-ground:var(--color-canvas)]"
            />
          }
          title="Create your first workspace"
          description="A workspace holds your team's documents, folders and chat. Invite people once it's set up."
          action={
            <Button icon={<PlusIcon className="size-4" />} onClick={() => setCreating(true)}>
              Create workspace
            </Button>
          }
        />
      ) : (
        <section className="flex flex-col gap-3">
          <Eyebrow>Your workspaces</Eyebrow>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {workspaces.data.map((workspace) => (
              <li key={workspace.id}>
                <WorkspaceCard workspace={workspace} />
              </li>
            ))}
          </ul>
        </section>
      )}

      <CreateWorkspaceDialog open={creating} onClose={() => setCreating(false)} />
    </div>
  )
}

function WorkspaceCard({ workspace }: { workspace: Workspace }) {
  const updated = formatDate(workspace.updatedAt)

  return (
    <Link
      to={`/w/${workspace.id}`}
      className="group flex h-full flex-col gap-4 rounded-card bg-canvas p-4 shadow-edge transition-[translate,box-shadow] duration-200 ease-out hover:-translate-y-0.5 hover:shadow-stock"
    >
      <div className="flex items-start justify-between gap-3">
        <span
          className={cn(
            'flex size-9 shrink-0 items-center justify-center rounded-field font-display text-body font-bold',
            workspaceMarkColor(workspace.id),
          )}
        >
          {workspace.name.trim().charAt(0).toUpperCase() || '?'}
        </span>
        <RoleTag role={workspace.role} />
      </div>
      <div className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-body font-semibold text-ink-strong group-hover:underline group-hover:underline-offset-4">
          {workspace.name}
        </span>
        {updated && (
          <span className="text-caption text-ink-faint">Updated {updated}</span>
        )}
      </div>
    </Link>
  )
}

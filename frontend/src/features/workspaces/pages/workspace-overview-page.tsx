import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { FolderIcon, PlusIcon, SettingsIcon, SparkleIcon } from '@/components/icons'
import { usePanels } from '@/components/layout/panels'
import { buttonStyles } from '@/components/ui/button-styles'
import { Menu } from '@/components/ui/menu'
import { Spinner } from '@/components/ui/spinner'
import { ActivityPreview } from '@/features/activity/components/activity-preview'
import { FolderContents } from '@/features/documents/components/folder-contents'
import { NewDocumentItems } from '@/features/documents/components/new-document-items'
import { RecentDocuments } from '@/features/documents/components/recent-documents'
import { useDocumentActions } from '@/features/documents/document-actions-context'
import { MembersPreview } from '@/features/members/components/members-preview'
import { canInvite } from '@/features/members/permissions'
import { cn } from '@/lib/cn'
import { useDocumentTitle } from '@/lib/document-title'
import { roleLabels } from '../permissions'
import { useCurrentWorkspace } from '../queries'

/**
 * /w/:workspaceId: the workspace's home: quick actions, the documents you opened here lately,
 * its top-level folders and documents, and its members and activity.
 */
export default function WorkspaceOverviewPage() {
  const workspace = useCurrentWorkspace()
  const members = workspace.membersCount
  useDocumentTitle(workspace.name)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="truncate text-title">{workspace.name}</h1>
          <p className="truncate font-mono text-caption text-ink-faint">
            {roleLabels[workspace.role]} · {members} member{members === 1 ? '' : 's'}
          </p>
        </div>
        <Link to="settings" className={buttonStyles({ variant: 'secondary', size: 'sm' })}>
          <SettingsIcon className="size-4" />
          Settings
        </Link>
      </div>

      <QuickActions />
      <RecentDocuments workspaceId={workspace.id} />

      <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        {/* Creating is in the quick actions above. */}
        <FolderContents folderId={null} title="Documents" showCreate={false} />
        <div className="flex min-w-0 flex-col gap-4">
          <MembersPreview
            workspaceId={workspace.id}
            count={members}
            linkLabel={canInvite(workspace.role) ? 'Manage' : 'View all'}
          />
          <ActivityPreview workspaceId={workspace.id} />
        </div>
      </div>
    </div>
  )
}

/** New document and New folder (editors), and the assistant (everyone). */
function QuickActions() {
  const actions = useDocumentActions()
  const { openPanel } = usePanels()

  return (
    <div className="grid gap-2 sm:grid-cols-3">
      {actions.canEdit && (
        <>
          <Menu
            label="New document"
            align="start"
            className="min-w-0"
            triggerClassName={tileClass}
            trigger={
              <TileContent
                icon={
                  actions.creatingDocument ? (
                    <Spinner className="size-4" />
                  ) : (
                    <PlusIcon className="size-4" />
                  )
                }
                label="New document"
                hint="Choose what to create"
                tone="sky"
              />
            }
          >
            <NewDocumentItems folderId={null} />
          </Menu>
          <ActionTile
            icon={<FolderIcon className="size-4" />}
            label="New folder"
            hint="Keep things organised"
            tone="amber"
            onClick={() => actions.createFolder(null)}
          />
        </>
      )}
      <ActionTile
        icon={<SparkleIcon className="size-4" />}
        label="Ask the assistant"
        hint="Search, summarise or draft"
        tone="sky"
        onClick={() => openPanel('assistant')}
      />
    </div>
  )
}

const tileClass =
  'flex w-full min-w-0 items-center gap-3 rounded-card bg-canvas p-3 text-left ring-1 ring-line-soft ring-inset transition-colors hover:bg-surface-soft hover:ring-line'

interface TileContentProps {
  icon: ReactNode
  label: string
  hint: string
  tone: 'sky' | 'amber'
}

function ActionTile({ onClick, ...content }: TileContentProps & { onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className={tileClass}>
      <TileContent {...content} />
    </button>
  )
}

function TileContent({ icon, label, hint, tone }: TileContentProps) {
  return (
    <>
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-field',
          tone === 'amber' ? 'bg-amber-wash text-amber-deep' : 'bg-sky-wash text-sky-deep',
        )}
      >
        {icon}
      </span>
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-ui font-medium text-ink-strong">{label}</span>
        <span className="truncate text-caption text-ink-muted">{hint}</span>
      </span>
    </>
  )
}

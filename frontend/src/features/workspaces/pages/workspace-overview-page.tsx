import { Link } from 'react-router'
import { SettingsIcon, SparkleIcon } from '@/components/icons'
import { usePanels } from '@/components/layout/panels'
import { Button } from '@/components/ui/button'
import { buttonStyles } from '@/components/ui/button-styles'
import { ActivityPreview } from '@/features/activity/components/activity-preview'
import { FolderContents } from '@/features/documents/components/folder-contents'
import { RecentDocuments } from '@/features/documents/components/recent-documents'
import { MembersPreview } from '@/features/members/components/members-preview'
import { canInvite } from '@/features/members/permissions'
import { useDocumentTitle } from '@/lib/document-title'
import { RoleTag } from '../components/role-tag'
import { useCurrentWorkspace } from '../queries'

/**
 * /w/:workspaceId: the workspace's home: the documents you opened here lately, its top-level
 * folders and documents (with the buttons to create more), and its members and activity.
 */
export default function WorkspaceOverviewPage() {
  const workspace = useCurrentWorkspace()
  const { openPanel } = usePanels()
  const members = workspace.membersCount
  useDocumentTitle(workspace.name)

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <h1 className="truncate text-title">{workspace.name}</h1>
          <p className="flex items-center gap-2 text-small text-ink-muted">
            <RoleTag role={workspace.role} />
            {members} member{members === 1 ? '' : 's'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="secondary"
            icon={<SparkleIcon className="size-4 text-sky-deep" />}
            onClick={() => openPanel('assistant')}
          >
            Ask the assistant
          </Button>
          <Link to="settings" className={buttonStyles({ variant: 'ghost' })}>
            <SettingsIcon className="size-4" />
            Settings
          </Link>
        </div>
      </div>

      <RecentDocuments workspaceId={workspace.id} />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <FolderContents folderId={null} title="Documents" />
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

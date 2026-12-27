import { Link } from 'react-router'
import { SettingsIcon, SparkleIcon } from '@/components/icons'
import { usePanels } from '@/components/layout/panels'
import { Button } from '@/components/ui/button'
import { buttonStyles } from '@/components/ui/button-styles'
import { ActivityPreview } from '@/features/activity/components/activity-preview'
import { FolderContents } from '@/features/documents/components/folder-contents'
import { RecentTile } from '@/features/documents/components/recent-documents'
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
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      {/* The workspace's name on a dark block, as the public page's sections open. */}
      <div className="on-ink flex flex-wrap items-end justify-between gap-4 rounded-panel bg-desk p-6 shadow-sheet sm:p-8">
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
          <Link to="settings" className={buttonStyles({ variant: 'secondary' })}>
            <SettingsIcon className="size-4" />
            Settings
          </Link>
        </div>
      </div>

      {/*
       * Two rows of tiles, a wide one and a narrow one in each. Tiles in a row are equally tall.
       * The second row fills the rest of a large screen (the 22rem is everything above it), and
       * its tiles scroll inside, so neither list can make it taller. The wide tiles are white and
       * the narrow ones dark, so each row is light and dark side by side.
       */}
      <div className="grid gap-4 lg:grid-cols-3">
        <RecentTile workspaceId={workspace.id} className="lg:col-span-2" />
        <MembersPreview
          workspaceId={workspace.id}
          count={members}
          linkLabel={canInvite(workspace.role) ? 'Manage' : 'View all'}
          className="on-ink"
        />
        <FolderContents
          folderId={null}
          title="Documents"
          tile
          className="lg:col-span-2 lg:h-[max(24rem,calc(100svh-22rem))]"
        />
        <ActivityPreview
          workspaceId={workspace.id}
          className="on-ink max-h-104 lg:h-[max(24rem,calc(100svh-22rem))] lg:max-h-none"
        />
      </div>
    </div>
  )
}

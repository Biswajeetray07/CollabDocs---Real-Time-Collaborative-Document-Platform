import { Link, useMatch } from 'react-router'
import { cn } from '@/lib/cn'
import { useDropTarget } from '../drag-and-drop'
import { folderUrl } from '../paths'
import { useDocument, useWorkspaceTree } from '../queries'
import { folderPath, type Tree } from '../tree'
import type { Folder } from '../types'

/**
 * The rest of the path in the top bar, after the workspace: folder › folder › document (or
 * Members, Activity, Settings). Folders link to themselves and take dropped items (moving them
 * there).
 * Small screens keep only the last step.
 */
export function LocationTrail({ workspaceId }: { workspaceId: string }) {
  const folderId = useMatch('/w/:workspaceId/f/:folderId')?.params.folderId ?? null
  const documentId = useMatch('/w/:workspaceId/d/:documentId')?.params.documentId ?? null
  const onMembers = useMatch('/w/:workspaceId/members') !== null
  const onSettings = useMatch('/w/:workspaceId/settings') !== null
  const onActivity = useMatch('/w/:workspaceId/activity') !== null
  const { tree } = useWorkspaceTree(workspaceId)

  if (onMembers) return <PageStep name="Members" />
  if (onActivity) return <PageStep name="Activity" />
  if (onSettings) return <PageStep name="Settings" />
  if (documentId) {
    return <DocumentSteps workspaceId={workspaceId} documentId={documentId} tree={tree} />
  }
  if (folderId && tree) {
    return (
      <FolderSteps
        workspaceId={workspaceId}
        folders={folderPath(tree, folderId)}
        lastIsCurrent
        tree={tree}
      />
    )
  }
  return null
}

function DocumentSteps({
  workspaceId,
  documentId,
  tree,
}: {
  workspaceId: string
  documentId: string
  tree: Tree | null
}) {
  const document = useDocument(workspaceId, documentId).data
  if (!document) return null

  return (
    <>
      {tree && (
        <FolderSteps
          workspaceId={workspaceId}
          folders={folderPath(tree, document.folderId)}
          tree={tree}
        />
      )}
      <PageStep name={document.name} />
    </>
  )
}

function FolderSteps({
  workspaceId,
  folders,
  lastIsCurrent = false,
  tree,
}: {
  workspaceId: string
  folders: Folder[]
  lastIsCurrent?: boolean
  tree: Tree
}) {
  return folders.map((folder, index) => {
    const isLast = index === folders.length - 1
    return (
      <FolderStep
        key={folder.id}
        workspaceId={workspaceId}
        folder={folder}
        isCurrent={lastIsCurrent && isLast}
        // On small screens only the page itself is shown.
        hideOnSmall={!(lastIsCurrent && isLast)}
        tree={tree}
      />
    )
  })
}

function FolderStep({
  workspaceId,
  folder,
  isCurrent,
  hideOnSmall,
  tree,
}: {
  workspaceId: string
  folder: Folder
  isCurrent: boolean
  hideOnSmall: boolean
  tree: Tree
}) {
  const { dropProps, isOver } = useDropTarget({ tree, folderId: folder.id })

  return (
    <li className={cn('min-w-0 items-center', hideOnSmall ? 'hidden md:flex' : 'flex')}>
      <Separator />
      <span
        {...dropProps}
        className={cn(
          'min-w-0 rounded-field px-1.5 py-1 transition-colors',
          isOver && 'bg-sky-wash text-sky-deep ring-1 ring-sky-line ring-inset',
        )}
      >
        {isCurrent ? (
          <span aria-current="page" className="block max-w-48 truncate text-ui text-ink-strong">
            {folder.name}
          </span>
        ) : (
          <Link
            to={folderUrl(workspaceId, folder.id)}
            className="block max-w-40 truncate text-ui text-ink-muted hover:text-ink-strong"
          >
            {folder.name}
          </Link>
        )}
      </span>
    </li>
  )
}

/** The page you are on: the last step, not a link. */
function PageStep({ name }: { name: string }) {
  return (
    <li className="flex min-w-0 items-center">
      <Separator />
      <span aria-current="page" className="block max-w-64 truncate px-1.5 text-ui text-ink-strong">
        {name}
      </span>
    </li>
  )
}

function Separator() {
  return (
    <span aria-hidden="true" className="shrink-0 px-0.5 text-ink-faint">
      /
    </span>
  )
}

import { Link, useParams } from 'react-router'
import { FolderIcon } from '@/components/icons'
import { buttonStyles } from '@/components/ui/button-styles'
import { PageSpinner } from '@/components/ui/spinner'
import { QueryError } from '@/components/ui/query-error'
import { useCurrentWorkspace } from '@/features/workspaces/queries'
import { useDocumentTitle } from '@/lib/document-title'
import { FolderContents } from '../components/folder-contents'
import { ItemMenu } from '../components/item-menu'
import { useDocumentActions } from '../document-actions-context'
import { useWorkspaceTree } from '../queries'

/** /w/:workspaceId/f/:folderId: one folder, its path and what is inside it. */
export default function FolderPage() {
  const folderId = useParams().folderId ?? ''
  const { workspaceId } = useDocumentActions()
  const { tree, error, retry, retrying } = useWorkspaceTree(workspaceId)
  const folder = tree?.foldersById.get(folderId)
  const workspaceName = useCurrentWorkspace().name
  useDocumentTitle(tree && !folder ? 'Folder not found' : folder?.name, workspaceName)

  if (error && !tree) {
    return (
      <div className="mx-auto max-w-xl">
        <QueryError what="this folder" error={error} onRetry={retry} retrying={retrying} />
      </div>
    )
  }
  if (!tree) return <PageSpinner label="Loading folder" />
  if (!folder) return <FolderNotFound workspaceId={workspaceId} />

  const folders = tree.childFolders.get(folder.id)?.length ?? 0
  const documents = tree.childDocuments.get(folder.id)?.length ?? 0

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6">
      {/* The path to it is in the top bar. */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-card bg-amber-wash text-amber-deep">
            <FolderIcon className="size-5" />
          </span>
          <div className="flex min-w-0 flex-col gap-0.5">
            <h1 className="truncate text-title">{folder.name}</h1>
            <p className="truncate font-mono text-caption text-ink-faint">
              {folders} folder{folders === 1 ? '' : 's'} · {documents} document
              {documents === 1 ? '' : 's'}
            </p>
          </div>
        </div>
        <ItemMenu target={{ kind: 'folder', item: folder }} />
      </div>

      <FolderContents folderId={folder.id} title="In this folder" />
    </div>
  )
}

function FolderNotFound({ workspaceId }: { workspaceId: string }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <p className="font-mono text-caption tracking-widest text-ink-faint uppercase">
        Folder not found
      </p>
      <h1 className="text-title">This folder isn't here</h1>
      <p className="text-body text-ink-muted">
        It may have been deleted, or the link is wrong. Everything left in the workspace is in the
        sidebar.
      </p>
      <Link to={`/w/${workspaceId}`} className={buttonStyles({ variant: 'primary' })}>
        Back to the workspace
      </Link>
    </div>
  )
}

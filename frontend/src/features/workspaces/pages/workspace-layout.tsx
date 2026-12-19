import { useEffect } from 'react'
import { Link, Outlet } from 'react-router'
import { buttonStyles } from '@/components/ui/button-styles'
import { QueryError } from '@/components/ui/query-error'
import { PageSpinner } from '@/components/ui/spinner'
import { useCurrentUser } from '@/features/auth/session'
import { WorkspaceAssistant } from '@/features/assistant/components/assistant-panel'
import { WorkspaceChat } from '@/features/chat/components/workspace-chat'
import { isApiError } from '@/lib/api/api-error'
import { useDocumentTitle } from '@/lib/document-title'
import { rememberLastWorkspaceId } from '../last-workspace'
import { useWorkspace, useWorkspaceIdParam } from '../queries'

/**
 * /w/:workspaceId and its sub-pages. Loads the workspace once; the pages below render only
 * after it has loaded, and read it with useCurrentWorkspace(). The workspace-wide panels (team
 * chat, assistant) live here too, so they are available (and the chat kept live) on every page
 * of the workspace.
 */
export default function WorkspaceLayout() {
  const workspaceId = useWorkspaceIdParam() ?? ''
  const user = useCurrentUser()
  const workspace = useWorkspace(workspaceId)
  const loadedId = workspace.data?.id

  // Remember it for the sidebar switcher on pages outside a workspace.
  useEffect(() => {
    if (loadedId) rememberLastWorkspaceId(user.id, loadedId)
  }, [loadedId, user.id])

  if (workspace.isPending) return <PageSpinner label="Loading workspace" />

  if (workspace.isError) {
    // 404 means it does not exist, was deleted, or you are not (or no longer) a member.
    if (isApiError(workspace.error) && workspace.error.status === 404) {
      return <WorkspaceNotFound />
    }
    return (
      <div className="mx-auto max-w-xl">
        <QueryError
          what="this workspace"
          error={workspace.error}
          onRetry={() => void workspace.refetch()}
          retrying={workspace.isFetching}
        />
      </div>
    )
  }

  return (
    <>
      <Outlet />
      <WorkspaceChat workspaceId={workspaceId} />
      <WorkspaceAssistant workspaceId={workspaceId} />
    </>
  )
}

function WorkspaceNotFound() {
  useDocumentTitle('Workspace not found')
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      <p className="font-mono text-caption tracking-widest text-ink-faint uppercase">
        Workspace not found
      </p>
      <h1 className="text-title">You can't open this workspace</h1>
      <p className="text-body text-ink-muted">
        It may have been deleted, or you're not a member. Ask its owner for an invitation if you
        need access.
      </p>
      <Link to="/" className={buttonStyles({ variant: 'primary' })}>
        Go to your workspaces
      </Link>
    </div>
  )
}

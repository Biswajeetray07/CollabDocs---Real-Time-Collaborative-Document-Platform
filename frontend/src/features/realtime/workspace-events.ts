import type { QueryClient } from '@tanstack/react-query'
import { matchPath } from 'react-router'
import type { ToastApi } from '@/components/ui/toast-context'
import { activityKeys } from '@/features/activity/queries'
import { COMMENTS_KEY } from '@/features/comments/queries'
import { documentKeys } from '@/features/documents/queries'
import { memberKeys } from '@/features/members/queries'
import { notificationKeys } from '@/features/notifications/queries'
import { VERSIONS_KEY } from '@/features/versions/queries'
import { workspaceKeys, workspaceMutationKeys } from '@/features/workspaces/queries'
import type { Workspace, WorkspaceDetail } from '@/features/workspaces/types'

/*
 * Server events about workspaces (backend workspace-events and memberships modules). The
 * events only say what changed; the lists are then reloaded over HTTP, with the usual checks.
 */

export const WORKSPACE_CHANGED_EVENT = 'workspace:changed'
export const MEMBERSHIP_REVOKED_EVENT = 'workspace:membership:revoked'
export const NOTIFICATION_CREATED_EVENT = 'notification:created'

/** Every document-access query key contains this segment (see sharingKeys.access). */
const ACCESS_KEY = 'access'

type ChangeScope = 'tree' | 'members' | 'workspace' | 'activity'
const SCOPES: readonly ChangeScope[] = ['tree', 'members', 'workspace', 'activity']

type RevokedReason = 'REMOVED' | 'LEFT' | 'WORKSPACE_DELETED'

/** Changes arriving within this window are reloaded together. */
const COALESCE_MS = 250
/** While this tab is saving something, reloading waits (up to MAX_WAITS times this). */
const BUSY_WAIT_MS = 400
const MAX_WAITS = 10

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isScope(value: unknown): value is ChangeScope {
  return SCOPES.includes(value as ChangeScope)
}

/**
 * `workspace:changed { workspaceId, scopes }`: someone (possibly this tab) changed the
 * workspace. Marks the affected lists stale; those on screen reload, the rest reload when next
 * shown.
 *
 * Changes are gathered for a moment and reloaded together, and never while this tab is in the
 * middle of a write: a reload landing between a write and its answer could briefly undo what
 * the user just did (moves are shown before the server confirms them).
 */
export function createWorkspaceChangeHandler(queryClient: QueryClient) {
  const pending = new Map<string, Set<ChangeScope>>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let waits = 0

  const flush = () => {
    timer = undefined
    if (queryClient.isMutating() > 0 && waits < MAX_WAITS) {
      waits += 1
      timer = setTimeout(flush, BUSY_WAIT_MS)
      return
    }
    waits = 0
    const batch = [...pending]
    pending.clear()
    for (const [workspaceId, scopes] of batch) reload(queryClient, workspaceId, scopes)
  }

  return {
    handle: (payload: unknown) => {
      if (!isRecord(payload) || typeof payload.workspaceId !== 'string') return
      const scopes = Array.isArray(payload.scopes) ? payload.scopes.filter(isScope) : []
      if (scopes.length === 0) return

      const known = pending.get(payload.workspaceId) ?? new Set<ChangeScope>()
      for (const scope of scopes) known.add(scope)
      pending.set(payload.workspaceId, known)
      timer ??= setTimeout(flush, COALESCE_MS)
    },
    dispose: () => {
      clearTimeout(timer)
      timer = undefined
      pending.clear()
    },
  }
}

function reload(queryClient: QueryClient, workspaceId: string, scopes: Set<ChangeScope>) {
  if (scopes.has('tree')) {
    void queryClient.invalidateQueries({ queryKey: documentKeys.folders(workspaceId) })
    // Also each open document's details (they sit under the list's key), but not its comments
    // or versions: a rename or move elsewhere does not change them.
    void queryClient.invalidateQueries({
      queryKey: documentKeys.documents(workspaceId),
      predicate: (query) =>
        !query.queryKey.includes(COMMENTS_KEY) && !query.queryKey.includes(VERSIONS_KEY),
    })
    void queryClient.invalidateQueries({ queryKey: documentKeys.recent() })
  }
  if (scopes.has('members')) {
    void queryClient.invalidateQueries({ queryKey: memberKeys.members(workspaceId) })
    void queryClient.invalidateQueries({ queryKey: memberKeys.sentInvitations(workspaceId) })
    // Roles decide document permissions: an open document's access (yours and the share list).
    void queryClient.invalidateQueries({
      queryKey: documentKeys.documents(workspaceId),
      predicate: (query) => query.queryKey.includes(ACCESS_KEY),
    })
  }
  if (scopes.has('workspace')) {
    // The workspace itself (name, your role, member count) and the list in the switcher.
    void queryClient.invalidateQueries({
      queryKey: workspaceKeys.detail(workspaceId),
      exact: true,
    })
    void queryClient.invalidateQueries({ queryKey: workspaceKeys.list() })
  }
  if (scopes.has('activity')) {
    // Sent once the event is stored, so the reload includes it.
    void queryClient.invalidateQueries({ queryKey: activityKeys.all(workspaceId) })
  }
}

/** After a gap in the connection: events may have been missed, so everything shown reloads. */
export function reloadAfterReconnect(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: workspaceKeys.all })
  void queryClient.invalidateQueries({ queryKey: documentKeys.recent() })
  void queryClient.invalidateQueries({ queryKey: notificationKeys.all })
}

interface RevokedContext {
  queryClient: QueryClient
  navigate: (to: string, options: { replace: boolean }) => unknown
  toast: ToastApi
}

/**
 * `workspace:membership:revoked { workspaceId, reason }`: you lost access to a workspace
 * (removed by an admin, left it in another tab, or it was deleted). Leaves its pages if one is
 * open, forgets everything cached for it, and says why.
 */
export function handleMembershipRevoked(payload: unknown, context: RevokedContext) {
  if (!isRecord(payload) || typeof payload.workspaceId !== 'string') return
  const { queryClient, navigate, toast } = context
  const workspaceId = payload.workspaceId

  // This tab is leaving or deleting it itself; that flow navigates and confirms.
  if (queryClient.isMutating({ mutationKey: workspaceMutationKeys.exit(workspaceId) }) > 0) return

  const name =
    queryClient.getQueryData<Workspace[]>(workspaceKeys.list())?.find((w) => w.id === workspaceId)
      ?.name ??
    queryClient.getQueryData<WorkspaceDetail>(workspaceKeys.detail(workspaceId))?.name
  // Already forgotten here (this tab's own leave or delete finished first): nothing to tell.
  if (name === undefined) return

  // Leave its pages first, then forget it, so no open page asks the server for it again.
  const open = matchPath({ path: '/w/:workspaceId', end: false }, window.location.pathname)
  if (open?.params.workspaceId === workspaceId) navigate('/', { replace: true })

  queryClient.setQueryData<Workspace[]>(workspaceKeys.list(), (list) =>
    list?.filter((item) => item.id !== workspaceId),
  )
  queryClient.removeQueries({ queryKey: workspaceKeys.detail(workspaceId) })
  void queryClient.invalidateQueries({ queryKey: documentKeys.recent() })

  toast.show({ tone: 'info', ...revokedMessage(payload.reason, name) })
}

function revokedMessage(reason: unknown, name: string): { title: string; description: string } {
  switch (reason as RevokedReason) {
    case 'WORKSPACE_DELETED':
      return { title: `${name} was deleted`, description: 'Its owner deleted the workspace.' }
    case 'LEFT':
      return { title: `You left ${name}`, description: 'You left it in another tab or window.' }
    default:
      return {
        title: `You were removed from ${name}`,
        description: 'An admin removed you from this workspace.',
      }
  }
}

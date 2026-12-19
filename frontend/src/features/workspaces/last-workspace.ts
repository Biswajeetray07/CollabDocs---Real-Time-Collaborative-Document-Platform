import { useCurrentUser } from '@/features/auth/session'
import { useWorkspaceIdInUrl, useWorkspaces } from './queries'

/**
 * The workspace each user opened last on this device, so the sidebar and the switcher keep
 * showing it on pages outside a workspace (home, settings). Keyed by user: another account
 * signing in on the same browser never sees it. Only an id is stored; it is used only if it is
 * still in that user's workspace list.
 */
const keyFor = (userId: string) => `collabdocs:last-workspace:${userId}`

export function readLastWorkspaceId(userId: string): string | null {
  try {
    return localStorage.getItem(keyFor(userId))
  } catch {
    return null
  }
}

export function rememberLastWorkspaceId(userId: string, workspaceId: string): void {
  try {
    localStorage.setItem(keyFor(userId), workspaceId)
  } catch {
    // Storage blocked: the switcher just shows nothing outside a workspace.
  }
}

/**
 * The workspace the navigation shows: the one in the address, else the one used last (or the
 * first you belong to). So the sidebar keeps the same shape on Home and account settings; only
 * the highlighted link changes. null when you have no workspace (or the list is still loading).
 */
export function useNavWorkspaceId(): string | null {
  const user = useCurrentUser()
  const inUrl = useWorkspaceIdInUrl()
  const list = useWorkspaces().data
  if (inUrl) return inUrl
  if (!list || list.length === 0) return null
  const last = readLastWorkspaceId(user.id)
  return list.some((workspace) => workspace.id === last) ? last : list[0].id
}

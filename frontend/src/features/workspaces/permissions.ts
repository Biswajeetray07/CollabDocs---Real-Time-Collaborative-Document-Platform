import type { Tone } from '@/components/ui/tone'
import type { WorkspaceRole } from './types'

/*
 * What each role may do, mirroring the backend checks (workspace.service.ts). The UI only hides
 * or disables controls; the server enforces every rule regardless.
 */

export function canRenameWorkspace(role: WorkspaceRole): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}

export function canDeleteWorkspace(role: WorkspaceRole): boolean {
  return role === 'OWNER'
}

export const roleLabels: Record<WorkspaceRole, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  EDITOR: 'Editor',
  VIEWER: 'Viewer',
}

/** Same colours everywhere a role is shown (see tone.ts). */
export const roleTones: Record<WorkspaceRole, Tone> = {
  OWNER: 'amber',
  ADMIN: 'coral',
  EDITOR: 'cyan',
  VIEWER: 'grey',
}

/** Workspace names: 1-100 characters after trimming (backend rule). */
export function checkWorkspaceName(value: string): string | undefined {
  const name = value.trim()
  if (!name) return 'Give the workspace a name.'
  if (name.length > 100) return 'Use at most 100 characters.'
  return undefined
}

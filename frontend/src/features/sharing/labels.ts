import type { Tone } from '@/components/ui/tone'
import type { WorkspaceRole } from '@/features/workspaces/types'
import type { DocumentRole, EffectiveAccess } from './types'

export const accessLabels: Record<EffectiveAccess, string> = {
  ADMINISTRATOR: 'Full access',
  EDITOR: 'Can edit',
  COMMENTER: 'Can comment',
  VIEWER: 'Can view',
}

export const accessTones: Record<EffectiveAccess, Tone> = {
  ADMINISTRATOR: 'amber',
  EDITOR: 'cyan',
  COMMENTER: 'sky',
  VIEWER: 'grey',
}

export const DOCUMENT_ROLES: readonly DocumentRole[] = ['VIEWER', 'COMMENTER', 'EDITOR']

/** What a workspace editor or viewer gets when nothing is set for the document. */
export function inheritedAccess(role: WorkspaceRole): EffectiveAccess {
  if (role === 'OWNER' || role === 'ADMIN') return 'ADMINISTRATOR'
  return role
}

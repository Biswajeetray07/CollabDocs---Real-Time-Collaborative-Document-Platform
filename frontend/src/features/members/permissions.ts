import type { WorkspaceRole } from '@/features/workspaces/types'
import type { InvitableRole, WorkspaceInvitation, WorkspaceMember } from './types'

/*
 * What the signed-in user may do to other members, mirroring membership.service.ts. The UI
 * only offers allowed actions; the server enforces every rule regardless.
 */

export interface MemberActions {
  /** Roles this member can be given (never their current one, never OWNER). */
  assignableRoles: WorkspaceRole[]
  canRemove: boolean
  canMakeOwner: boolean
}

const NO_ACTIONS: MemberActions = { assignableRoles: [], canRemove: false, canMakeOwner: false }

export function memberActions(
  myRole: WorkspaceRole,
  myUserId: string,
  member: WorkspaceMember,
): MemberActions {
  // Nobody acts on themselves (leaving is separate) or on the owner.
  if (member.userId === myUserId || member.role === 'OWNER') return NO_ACTIONS

  if (myRole === 'OWNER') {
    return {
      assignableRoles: (['ADMIN', 'EDITOR', 'VIEWER'] as const).filter((r) => r !== member.role),
      canRemove: true,
      canMakeOwner: true,
    }
  }

  // Admins manage editors and viewers only, and cannot promote anyone to admin.
  if (myRole === 'ADMIN' && member.role !== 'ADMIN') {
    return {
      assignableRoles: (['EDITOR', 'VIEWER'] as const).filter((r) => r !== member.role),
      canRemove: true,
      canMakeOwner: false,
    }
  }

  return NO_ACTIONS
}

export function hasAnyAction(actions: MemberActions): boolean {
  return actions.assignableRoles.length > 0 || actions.canRemove || actions.canMakeOwner
}

export function canInvite(role: WorkspaceRole): boolean {
  return role === 'OWNER' || role === 'ADMIN'
}

/** The owner cannot leave: they transfer ownership or delete the workspace instead. */
export function canLeave(role: WorkspaceRole): boolean {
  return role !== 'OWNER'
}

/**
 * Still open. The server stores PENDING until someone touches an expired invitation, so the
 * expiry date is checked here too.
 */
export function isOpenInvitation(invitation: WorkspaceInvitation): boolean {
  return invitation.status === 'PENDING' && Date.parse(invitation.expiresAt) > Date.now()
}

export const invitableRoles: { role: InvitableRole; label: string; description: string }[] = [
  {
    role: 'EDITOR',
    label: 'Editor',
    description: 'Can create and edit documents.',
  },
  {
    role: 'VIEWER',
    label: 'Viewer',
    description: 'Can open and read documents, but not change them.',
  },
]

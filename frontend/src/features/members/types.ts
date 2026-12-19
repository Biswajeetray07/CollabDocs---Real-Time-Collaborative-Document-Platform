import type { WorkspaceRole } from '@/features/workspaces/types'

/** GET /api/workspaces/:id/members items. */
export interface WorkspaceMember {
  /** Membership id. */
  id: string
  userId: string
  email: string
  name: string | null
  role: WorkspaceRole
  joinedAt: string
}

export type InvitationStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED' | 'EXPIRED'

/** Invitations can only grant these roles; admins are promoted afterwards. */
export type InvitableRole = Extract<WorkspaceRole, 'EDITOR' | 'VIEWER'>

export interface WorkspaceInvitation {
  id: string
  workspaceId: string
  workspaceName: string
  inviter: { id: string; name: string | null; email: string }
  /** Only the address: whether it belongs to an account is never revealed. */
  invitee: { email: string }
  role: WorkspaceRole
  status: InvitationStatus
  expiresAt: string
  createdAt: string
}

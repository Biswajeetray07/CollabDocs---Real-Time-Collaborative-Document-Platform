import type { AuthMessage } from '@/features/auth/types'
import type { WorkspaceRole } from '@/features/workspaces/types'
import { api } from '@/lib/api/client'
import type {
  InvitableRole,
  InvitationStatus,
  WorkspaceInvitation,
  WorkspaceMember,
} from './types'

const workspacePath = (workspaceId: string) => `/workspaces/${encodeURIComponent(workspaceId)}`
const invitationPath = (invitationId: string) =>
  `/invitations/${encodeURIComponent(invitationId)}`

/** The backend pages invitation lists; 100 is its maximum and plenty for one screen. */
const INVITATION_PAGE_SIZE = 100

export const membersApi = {
  /** Every member, in the order they joined. Any member may list them. */
  list: (workspaceId: string, signal?: AbortSignal) =>
    api.get<WorkspaceMember[]>(`${workspacePath(workspaceId)}/members`, { signal }),

  changeRole: (workspaceId: string, userId: string, role: WorkspaceRole) =>
    api.patch<WorkspaceMember>(
      `${workspacePath(workspaceId)}/members/${encodeURIComponent(userId)}`,
      { role },
    ),

  remove: (workspaceId: string, userId: string) =>
    api.delete<AuthMessage>(`${workspacePath(workspaceId)}/members/${encodeURIComponent(userId)}`),

  /** The current owner becomes an admin. Returns the new owner. */
  transferOwnership: (workspaceId: string, userId: string) =>
    api.post<WorkspaceMember>(`${workspacePath(workspaceId)}/transfer-ownership`, { userId }),

  /** Not allowed for the owner. */
  leave: (workspaceId: string) =>
    api.delete<AuthMessage>(`${workspacePath(workspaceId)}/membership`),
}

export const invitationsApi = {
  create: (workspaceId: string, input: { email: string; role: InvitableRole }) =>
    api.post<WorkspaceInvitation>(`${workspacePath(workspaceId)}/invitations`, input),

  /** Owner or admin only. Newest first. */
  listForWorkspace: (workspaceId: string, status: InvitationStatus, signal?: AbortSignal) =>
    api.get<WorkspaceInvitation[]>(`${workspacePath(workspaceId)}/invitations`, {
      query: { status, limit: INVITATION_PAGE_SIZE },
      signal,
    }),

  /** Invitations addressed to your email, any status. Newest first. */
  listReceived: (signal?: AbortSignal) =>
    api.get<WorkspaceInvitation[]>('/invitations/received', {
      query: { limit: INVITATION_PAGE_SIZE },
      signal,
    }),

  respond: (invitationId: string, status: 'ACCEPTED' | 'DECLINED') =>
    api.patch<WorkspaceInvitation>(`${invitationPath(invitationId)}/respond`, { status }),

  cancel: (invitationId: string) =>
    api.patch<WorkspaceInvitation>(`${invitationPath(invitationId)}/cancel`),
}

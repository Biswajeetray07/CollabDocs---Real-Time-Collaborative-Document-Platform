import type { AuthMessage } from '@/features/auth/types'
import { api } from '@/lib/api/client'
import type { Workspace, WorkspaceDetail } from './types'

export interface WorkspaceNameInput {
  name: string
}

const path = (workspaceId: string) => `/workspaces/${encodeURIComponent(workspaceId)}`

export const workspacesApi = {
  /** Every workspace you belong to, most recently joined first. */
  list: (signal?: AbortSignal) => api.get<Workspace[]>('/workspaces', { signal }),

  /** 404 when it does not exist or you are not a member (the two look the same on purpose). */
  get: (workspaceId: string, signal?: AbortSignal) =>
    api.get<WorkspaceDetail>(path(workspaceId), { signal }),

  /** You become its owner. */
  create: (input: WorkspaceNameInput) => api.post<Workspace>('/workspaces', input),

  /** Owner or admin only. */
  rename: (workspaceId: string, input: WorkspaceNameInput) =>
    api.patch<Workspace>(path(workspaceId), input),

  /** Owner only. Permanent: documents, folders, chat and invitations go with it. */
  remove: (workspaceId: string) => api.delete<AuthMessage>(path(workspaceId)),
}

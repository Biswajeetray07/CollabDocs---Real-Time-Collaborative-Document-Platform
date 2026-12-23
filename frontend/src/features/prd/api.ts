import { api } from '@/lib/api/client'
import type { PrdChanges, PrdDetails } from './types'

const prdPath = (workspaceId: string, documentId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/documents/${encodeURIComponent(documentId)}/prd`

export const prdApi = {
  get: (workspaceId: string, documentId: string, signal?: AbortSignal) =>
    api.get<PrdDetails>(prdPath(workspaceId, documentId), { signal }),

  update: (workspaceId: string, documentId: string, changes: PrdChanges) =>
    api.patch<PrdDetails>(prdPath(workspaceId, documentId), changes),

  /** Notifies the workspace's owners and admins. */
  requestReview: (workspaceId: string, documentId: string) =>
    api.post<PrdDetails>(`${prdPath(workspaceId, documentId)}/review-request`),

  withdrawReview: (workspaceId: string, documentId: string) =>
    api.delete<PrdDetails>(`${prdPath(workspaceId, documentId)}/review-request`),

  /** Workspace owners and admins only (403 for everyone else). Saves the text as a version. */
  approve: (workspaceId: string, documentId: string) =>
    api.post<PrdDetails>(`${prdPath(workspaceId, documentId)}/approval`),

  removeApproval: (workspaceId: string, documentId: string) =>
    api.delete<PrdDetails>(`${prdPath(workspaceId, documentId)}/approval`),
}

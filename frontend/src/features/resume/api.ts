import { api } from '@/lib/api/client'
import type { ResumeDetails } from './types'

const resumePath = (workspaceId: string, documentId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/documents/${encodeURIComponent(documentId)}/resume`

export const resumeApi = {
  get: (workspaceId: string, documentId: string, signal?: AbortSignal) =>
    api.get<ResumeDetails>(resumePath(workspaceId, documentId), { signal }),

  /** Only what is given changes; links are sent as the whole list. */
  update: (workspaceId: string, documentId: string, changes: Partial<ResumeDetails>) =>
    api.patch<ResumeDetails>(resumePath(workspaceId, documentId), changes),
}

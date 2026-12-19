import { api } from '@/lib/api/client'
import {
  VERSIONS_PAGE_SIZE,
  type DeletedVersion,
  type DocumentVersion,
  type RestoreResult,
  type VersionSummary,
} from './types'

const versionsPath = (documentId: string) =>
  `/documents/${encodeURIComponent(documentId)}/versions`

export const versionsApi = {
  /** One page of the history, newest first. */
  list: (documentId: string, offset: number, signal?: AbortSignal) =>
    api.get<VersionSummary[]>(versionsPath(documentId), {
      query: { limit: VERSIONS_PAGE_SIZE, offset },
      signal,
    }),

  get: (documentId: string, versionNumber: number, signal?: AbortSignal) =>
    api.get<DocumentVersion>(`${versionsPath(documentId)}/${versionNumber}`, { signal }),

  /**
   * Saves the current content (live edits included) as a version. Nothing changed since the
   * last saved version: that version is returned instead of a new one.
   */
  save: (documentId: string, name: string) =>
    api.post<DocumentVersion>(versionsPath(documentId), name ? { name } : {}),

  /** The current content is kept as the automatic version first. */
  restore: (documentId: string, versionNumber: number) =>
    api.post<RestoreResult>(`${versionsPath(documentId)}/${versionNumber}/restore`, {}),

  /** Permanent. Workspace owners and admins only (403 for everyone else). */
  remove: (documentId: string, versionNumber: number) =>
    api.delete<DeletedVersion>(`${versionsPath(documentId)}/${versionNumber}`),
}

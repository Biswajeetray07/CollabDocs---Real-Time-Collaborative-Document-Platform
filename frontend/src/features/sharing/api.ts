import { api } from '@/lib/api/client'
import type {
  DocumentRole,
  MemberAccess,
  MyDocumentAccess,
  SharedDocumentsPage,
} from './types'

const accessPath = (workspaceId: string, documentId: string) =>
  `/workspaces/${encodeURIComponent(workspaceId)}/documents/${encodeURIComponent(documentId)}/access`

export const sharingApi = {
  /** Your own permission on the document and what it allows. */
  mine: (workspaceId: string, documentId: string, signal?: AbortSignal) =>
    api.get<MyDocumentAccess>(`${accessPath(workspaceId, documentId)}/me`, { signal }),

  /** Every member's access. Only for people who may share (403 otherwise). */
  members: (workspaceId: string, documentId: string, signal?: AbortSignal) =>
    api.get<MemberAccess[]>(accessPath(workspaceId, documentId), { signal }),

  /** Sets (or changes) one member's permission on this document. */
  set: (workspaceId: string, documentId: string, userId: string, role: DocumentRole) =>
    api.patch<unknown>(`${accessPath(workspaceId, documentId)}/${encodeURIComponent(userId)}`, {
      role,
    }),

  /** Back to their workspace role (owners and admins only). */
  remove: (workspaceId: string, documentId: string, userId: string) =>
    api.delete<unknown>(`${accessPath(workspaceId, documentId)}/${encodeURIComponent(userId)}`),

  /** Documents with a permission set just for you, newest share first. */
  sharedWithMe: (page: number, limit: number, signal?: AbortSignal) =>
    api.get<SharedDocumentsPage>('/documents/shared-with-me', {
      query: { page, limit, sortBy: 'sharedAt', sortOrder: 'desc' },
      signal,
    }),
}

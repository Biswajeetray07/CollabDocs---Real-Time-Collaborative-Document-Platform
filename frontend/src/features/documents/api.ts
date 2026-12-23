import type { AuthMessage } from '@/features/auth/types'
import { api } from '@/lib/api/client'
import type { DocumentItem, DocumentType, Folder, RecentDocument } from './types'

const ws = (workspaceId: string) => `/workspaces/${encodeURIComponent(workspaceId)}`
const folderPath = (workspaceId: string, folderId: string) =>
  `${ws(workspaceId)}/folders/${encodeURIComponent(folderId)}`
const documentPath = (workspaceId: string, documentId: string) =>
  `${ws(workspaceId)}/documents/${encodeURIComponent(documentId)}`

/**
 * Folders nest without a depth limit. The list endpoint returns every folder of the workspace
 * as a flat array; the tree is built on the client (tree.ts).
 */
export const foldersApi = {
  listAll: (workspaceId: string, signal?: AbortSignal) =>
    api.get<Folder[]>(`${ws(workspaceId)}/folders`, { signal }),

  create: (workspaceId: string, input: { name: string; parentFolderId: string | null }) =>
    api.post<Folder>(`${ws(workspaceId)}/folders`, input),

  rename: (workspaceId: string, folderId: string, name: string) =>
    api.patch<Folder>(folderPath(workspaceId, folderId), { name }),

  /** null moves it to the workspace root. */
  move: (workspaceId: string, folderId: string, parentFolderId: string | null) =>
    api.patch<Folder>(`${folderPath(workspaceId, folderId)}/move`, { parentFolderId }),

  /** Deletes everything inside too (subfolders, documents), all or nothing. */
  remove: (workspaceId: string, folderId: string) =>
    api.delete<AuthMessage>(folderPath(workspaceId, folderId)),
}

export const documentsApi = {
  /** Every document of the workspace, flat. Any member may list and open them. */
  listAll: (workspaceId: string, signal?: AbortSignal) =>
    api.get<DocumentItem[]>(`${ws(workspaceId)}/documents`, { signal }),

  get: (workspaceId: string, documentId: string, signal?: AbortSignal) =>
    api.get<DocumentItem>(documentPath(workspaceId, documentId), { signal }),

  /** Without a type: a blank document. */
  create: (
    workspaceId: string,
    input: { name: string; folderId: string | null; type?: DocumentType },
  ) => api.post<DocumentItem>(`${ws(workspaceId)}/documents`, input),

  rename: (workspaceId: string, documentId: string, name: string) =>
    api.patch<DocumentItem>(documentPath(workspaceId, documentId), { name }),

  move: (workspaceId: string, documentId: string, folderId: string | null) =>
    api.patch<DocumentItem>(`${documentPath(workspaceId, documentId)}/move`, { folderId }),

  remove: (workspaceId: string, documentId: string) =>
    api.delete<AuthMessage>(documentPath(workspaceId, documentId)),

  /** Documents you opened most recently, across every workspace you belong to. */
  recent: (limit: number, signal?: AbortSignal) =>
    api.get<RecentDocument[]>('/documents/recent', { query: { limit }, signal }),
}

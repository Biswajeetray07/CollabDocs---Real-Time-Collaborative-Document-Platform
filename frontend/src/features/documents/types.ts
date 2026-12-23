/** GET /api/workspaces/:id/folders items. Dates are ISO strings. */
export interface Folder {
  id: string
  workspaceId: string
  /** null at the workspace root. */
  parentFolderId: string | null
  name: string
  createdById: string
  createdAt: string
  updatedAt: string
}

/** What a document is (backend DocumentType): decides its screen. Set once, when it is created. */
export type DocumentType =
  | 'DOCUMENT'
  | 'ROADMAP'
  | 'PRD'
  | 'RESEARCH_PAPER'
  | 'RESUME'
  | 'BLOG_POST'

/**
 * GET /api/workspaces/:id/documents items. Content is not included: it travels over the live
 * connection (features/editor).
 */
export interface DocumentItem {
  id: string
  workspaceId: string
  /** null at the workspace root. */
  folderId: string | null
  name: string
  type: DocumentType
  createdById: string
  createdAt: string
  updatedAt: string
}

/** GET /api/documents/recent items: documents you opened, across your workspaces. */
export interface RecentDocument {
  id: string
  name: string
  type: DocumentType
  workspaceId: string
  workspaceName: string
  folderId: string | null
  createdAt: string
  updatedAt: string
  lastOpenedAt: string
}

/** Something in the tree that the shared actions (rename, move, delete) work on. */
export type TreeItem = { kind: 'folder'; item: Folder } | { kind: 'document'; item: DocumentItem }

import type { DocumentType } from '@/features/documents/types'
import type { WorkspaceRole } from '@/features/workspaces/types'

/** A permission set on one document for one member (backend DocumentRole). */
export type DocumentRole = 'VIEWER' | 'COMMENTER' | 'EDITOR'

/** What someone can do on a document, all things considered. Owners and admins: ADMINISTRATOR. */
export type EffectiveAccess = 'ADMINISTRATOR' | DocumentRole

/** WORKSPACE: follows their workspace role. DOCUMENT: set for this document. */
export type AccessSource = 'WORKSPACE' | 'DOCUMENT'

/** GET …/documents/:id/access/me: your own permission and what it allows. */
export interface MyDocumentAccess {
  workspaceRole: WorkspaceRole
  documentRole: DocumentRole | null
  effectiveAccess: EffectiveAccess
  accessSource: AccessSource
  canRead: boolean
  canComment: boolean
  canEdit: boolean
  canShare: boolean
  canManageAccess: boolean
  canRename: boolean
  canMove: boolean
  canDelete: boolean
}

/** GET …/documents/:id/access items: every workspace member's access to the document. */
export interface MemberAccess {
  userId: string
  email: string
  name: string | null
  workspaceRole: WorkspaceRole
  documentRole: DocumentRole | null
  effectiveAccess: EffectiveAccess
  accessSource: AccessSource
}

interface SharedUser {
  id: string
  name: string | null
  email: string
}

/** GET /documents/shared-with-me items: documents with a permission set just for you. */
export interface SharedDocument {
  documentId: string
  workspaceId: string
  name: string
  type: DocumentType
  /** Who created the document (not a permission). */
  owner: SharedUser
  /** Who shared it; null if that account was deleted. */
  sharedBy: SharedUser | null
  permission: DocumentRole
  sharedAt: string
  updatedAt: string
}

export interface SharedDocumentsPage {
  documents: SharedDocument[]
  total: number
  page: number
  limit: number
  totalPages: number
}

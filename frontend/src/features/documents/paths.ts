import type { WorkspaceRole } from '@/features/workspaces/types'

/** Workspace overview = the root folder's page. */
export function folderUrl(workspaceId: string, folderId: string | null): string {
  return folderId ? `/w/${workspaceId}/f/${folderId}` : `/w/${workspaceId}`
}

export function documentUrl(workspaceId: string, documentId: string): string {
  return `/w/${workspaceId}/d/${documentId}`
}

/**
 * Creating, renaming, moving and deleting folders and documents: owners, admins and editors.
 * The backend has no endpoint for one document's effective permission, so this goes by the
 * workspace role; a per-document override (module 7) can still make the server refuse, and its
 * message is shown then.
 */
export function canEditStructure(role: WorkspaceRole | undefined): boolean {
  return role === 'OWNER' || role === 'ADMIN' || role === 'EDITOR'
}

/** Router state for a document that was just created: its title opens for editing. */
export interface NewDocumentState {
  justCreated?: boolean
}

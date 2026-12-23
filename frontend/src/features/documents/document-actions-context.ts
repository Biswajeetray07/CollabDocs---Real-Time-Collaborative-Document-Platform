import { createContext, useContext } from 'react'
import type { DocumentType, TreeItem } from './types'

/**
 * Create, rename, move and delete, shared by the sidebar tree, the folder pages and the
 * document page. One provider (in the app shell) owns the dialogs, so each row only calls
 * these functions instead of rendering dialogs of its own.
 */
export interface DocumentActions {
  workspaceId: string
  /** Whether the signed-in user may change folders and documents here. */
  canEdit: boolean
  /** Creates "Untitled …" in the folder (null = root) and opens it; a blank document by default. */
  createDocument: (folderId: string | null, type?: DocumentType) => void
  creatingDocument: boolean
  createFolder: (parentFolderId: string | null) => void
  rename: (target: TreeItem) => void
  /** Opens the "Move to…" dialog. */
  move: (target: TreeItem) => void
  /** Moves straight away (drag and drop): shows at once, then a toast with the outcome. */
  moveTo: (target: TreeItem, folderId: string | null) => void
  remove: (target: TreeItem) => void
}

export const DocumentActionsContext = createContext<DocumentActions | null>(null)

/** Only inside a workspace (the provider gives null elsewhere). */
export function useDocumentActions(): DocumentActions {
  const actions = useContext(DocumentActionsContext)
  if (!actions) throw new Error('useDocumentActions() must be used inside a workspace')
  return actions
}

export function useOptionalDocumentActions(): DocumentActions | null {
  return useContext(DocumentActionsContext)
}

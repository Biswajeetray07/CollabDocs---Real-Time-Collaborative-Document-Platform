/** Search (backend module search): documents by name or text, folders by name. */

/** The server answers 400 below this; nothing is sent until the query is this long. */
export const MIN_QUERY_LENGTH = 2
export const MAX_QUERY_LENGTH = 100

/** Wait after the last key press before searching. */
export const SEARCH_DEBOUNCE_MS = 250

/** Where to search: one workspace, or every workspace you belong to. */
export type SearchScope = 'workspace' | 'all'

export interface DocumentSearchResult {
  id: string
  name: string
  workspaceId: string
  workspaceName: string
  folderId: string | null
  updatedAt: string
  matchedIn: Array<'name' | 'content'>
  /** Text around the first match in the document ("…" marks cut text); null for a name match. */
  snippet: string | null
}

export interface FolderSearchResult {
  id: string
  name: string
  workspaceId: string
  workspaceName: string
  parentFolderId: string | null
  updatedAt: string
}

export interface SearchResults {
  query: string
  /** Name matches first, then the most recently edited. */
  documents: DocumentSearchResult[]
  /** Most recently changed first. */
  folders: FolderSearchResult[]
}

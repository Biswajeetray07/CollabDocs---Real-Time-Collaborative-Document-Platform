import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { documentUrl, folderUrl } from '@/features/documents/paths'
import { documentsQueryOptions, foldersQueryOptions } from '@/features/documents/queries'
import { buildTree, folderPath, type Tree } from '@/features/documents/tree'
import type { DocumentSearchResult, FolderSearchResult, SearchResults } from './types'

/** One result, documents and folders in one list (for moving through them with the keys). */
export type SearchItem =
  | { kind: 'document'; result: DocumentSearchResult }
  | { kind: 'folder'; result: FolderSearchResult }

/** Documents first (name matches first), then folders, as the server ordered them. */
export function toItems(results: SearchResults | undefined): SearchItem[] {
  if (!results) return []
  return [
    ...results.documents.map((result) => ({ kind: 'document' as const, result })),
    ...results.folders.map((result) => ({ kind: 'folder' as const, result })),
  ]
}

export function itemUrl(item: SearchItem): string {
  return item.kind === 'document'
    ? documentUrl(item.result.workspaceId, item.result.id)
    : folderUrl(item.result.workspaceId, item.result.id)
}

/**
 * Where a result is: "Specs / API", with the workspace first when searching all of them
 * ("Acme / Specs / API"); "Top level" at a workspace's root. Folder names need that workspace's
 * tree (only the current one is loaded).
 */
export function locationOf(
  item: SearchItem,
  { showWorkspace, tree }: { showWorkspace: boolean; tree: Tree | null },
): string {
  const folderId = item.kind === 'document' ? item.result.folderId : item.result.parentFolderId
  const parts = showWorkspace ? [item.result.workspaceName] : []
  if (tree && folderId) parts.push(...folderPath(tree, folderId).map((folder) => folder.name))
  return parts.length > 0 ? parts.join(' / ') : 'Top level'
}

/** The folders and documents of `workspaceId` as a tree; null outside a workspace or loading. */
export function useTreeIfAny(workspaceId: string | null): Tree | null {
  const folders = useQuery({ ...foldersQueryOptions(workspaceId ?? ''), enabled: !!workspaceId })
  const documents = useQuery({
    ...documentsQueryOptions(workspaceId ?? ''),
    enabled: !!workspaceId,
  })
  return useMemo(
    () =>
      workspaceId && folders.data && documents.data
        ? buildTree(folders.data, documents.data)
        : null,
    [workspaceId, folders.data, documents.data],
  )
}

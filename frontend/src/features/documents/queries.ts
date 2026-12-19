import { useMemo } from 'react'
import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { workspaceKeys } from '@/features/workspaces/queries'
import { documentsApi, foldersApi } from './api'
import { buildTree } from './tree'
import type { DocumentItem } from './types'

/**
 * Folders and documents live under the workspace's key, so leaving or deleting the workspace
 * forgets them. One document's detail sits under the documents list key.
 */
export const documentKeys = {
  folders: (workspaceId: string) => [...workspaceKeys.detail(workspaceId), 'folders'] as const,
  documents: (workspaceId: string) =>
    [...workspaceKeys.detail(workspaceId), 'documents'] as const,
  document: (workspaceId: string, documentId: string) =>
    [...documentKeys.documents(workspaceId), documentId] as const,
  recent: () => ['documents', 'recent'] as const,
}

const RECENT_LIMIT = 8

export const foldersQueryOptions = (workspaceId: string) =>
  queryOptions({
    queryKey: documentKeys.folders(workspaceId),
    queryFn: ({ signal }) => foldersApi.listAll(workspaceId, signal),
  })

export const documentsQueryOptions = (workspaceId: string) =>
  queryOptions({
    queryKey: documentKeys.documents(workspaceId),
    queryFn: ({ signal }) => documentsApi.listAll(workspaceId, signal),
  })

export function useFolders(workspaceId: string) {
  return useQuery(foldersQueryOptions(workspaceId))
}

export function useDocuments(workspaceId: string) {
  return useQuery(documentsQueryOptions(workspaceId))
}

/** One document. Shows the copy from the list straight away while it loads. */
export function useDocument(workspaceId: string, documentId: string) {
  const queryClient = useQueryClient()
  // Typed explicitly: otherwise the placeholderData function is taken for the data type.
  return useQuery<DocumentItem>({
    queryKey: documentKeys.document(workspaceId, documentId),
    queryFn: ({ signal }) => documentsApi.get(workspaceId, documentId, signal),
    placeholderData: () =>
      queryClient
        .getQueryData<DocumentItem[]>(documentKeys.documents(workspaceId))
        ?.find((document) => document.id === documentId),
  })
}

/**
 * Folders and documents of a workspace as a tree. Pending until both lists loaded; `error` is
 * the first failure, `retry` refetches whichever failed.
 */
export function useWorkspaceTree(workspaceId: string) {
  const folders = useFolders(workspaceId)
  const documents = useDocuments(workspaceId)
  const tree = useMemo(
    () => (folders.data && documents.data ? buildTree(folders.data, documents.data) : null),
    [folders.data, documents.data],
  )

  return {
    tree,
    error: folders.error ?? documents.error,
    retrying: folders.isFetching || documents.isFetching,
    retry: () => {
      if (folders.isError) void folders.refetch()
      if (documents.isError) void documents.refetch()
    },
  }
}

export function useRecentDocuments() {
  return useQuery({
    queryKey: documentKeys.recent(),
    queryFn: ({ signal }) => documentsApi.recent(RECENT_LIMIT, signal),
  })
}

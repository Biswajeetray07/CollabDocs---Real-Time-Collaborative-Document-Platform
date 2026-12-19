import { useMutation, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { documentsApi, foldersApi } from './api'
import { documentKeys } from './queries'
import { buildTree, folderAndDescendants } from './tree'
import type { DocumentItem, Folder } from './types'

/*
 * Every write updates the cached lists from the server's answer, so the sidebar tree, the
 * folder pages and the document page change at once. Other members' screens follow through the
 * live connection: a `workspace:changed` signal makes them reload the lists.
 *
 * Deletions are the exception: the caller first leaves the deleted item's page, then calls
 * forgetFolder/forgetDocument (below), so no open page asks the server for something gone.
 */

function updateFolders(qc: QueryClient, workspaceId: string, update: (list: Folder[]) => Folder[]) {
  qc.setQueryData<Folder[]>(documentKeys.folders(workspaceId), (list) => list && update(list))
}

function updateDocuments(
  qc: QueryClient,
  workspaceId: string,
  update: (list: DocumentItem[]) => DocumentItem[],
) {
  qc.setQueryData<DocumentItem[]>(documentKeys.documents(workspaceId), (list) =>
    list ? update(list) : list,
  )
}

function storeDocument(qc: QueryClient, document: DocumentItem) {
  updateDocuments(qc, document.workspaceId, (list) =>
    list.some((item) => item.id === document.id)
      ? list.map((item) => (item.id === document.id ? document : item))
      : [...list, document],
  )
  qc.setQueryData(documentKeys.document(document.workspaceId, document.id), document)
}

function storeFolder(qc: QueryClient, folder: Folder) {
  updateFolders(qc, folder.workspaceId, (list) =>
    list.some((item) => item.id === folder.id)
      ? list.map((item) => (item.id === folder.id ? folder : item))
      : [...list, folder],
  )
}

// ─── Folders ─────────────────────────────────────────────────────────────────

export function useCreateFolder(workspaceId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; parentFolderId: string | null }) =>
      foldersApi.create(workspaceId, input),
    onSuccess: (folder) => storeFolder(qc, folder),
  })
}

export function useRenameFolder(workspaceId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ folderId, name }: { folderId: string; name: string }) =>
      foldersApi.rename(workspaceId, folderId, name),
    onSuccess: (folder) => storeFolder(qc, folder),
  })
}

/**
 * Moves show at once: the cached list changes before the server answers, and changes back if
 * the server refuses. Only the moved item is put back, so other changes made meanwhile stay.
 */
export function useMoveFolder(workspaceId: string) {
  const qc = useQueryClient()
  const setParent = (folderId: string, parentFolderId: string | null) =>
    updateFolders(qc, workspaceId, (list) =>
      list.map((folder) => (folder.id === folderId ? { ...folder, parentFolderId } : folder)),
    )

  return useMutation({
    mutationFn: ({ folderId, parentFolderId }: { folderId: string; parentFolderId: string | null }) =>
      foldersApi.move(workspaceId, folderId, parentFolderId),
    onMutate: async ({ folderId, parentFolderId }) => {
      // A refetch finishing now would overwrite the optimistic change with older data.
      await qc.cancelQueries({ queryKey: documentKeys.folders(workspaceId), exact: true })
      const before = qc
        .getQueryData<Folder[]>(documentKeys.folders(workspaceId))
        ?.find((folder) => folder.id === folderId)
      setParent(folderId, parentFolderId)
      return { previousParentId: before ? before.parentFolderId : undefined }
    },
    onError: (_error, { folderId }, context) => {
      if (context?.previousParentId !== undefined) setParent(folderId, context.previousParentId)
    },
    onSuccess: (folder) => storeFolder(qc, folder),
  })
}

export function useDeleteFolder(workspaceId: string) {
  return useMutation({
    mutationFn: (folderId: string) => foldersApi.remove(workspaceId, folderId),
  })
}

/** After a folder was deleted: it, its subfolders and every document inside leave the cache. */
export function forgetFolder(qc: QueryClient, workspaceId: string, folderId: string) {
  const folders = qc.getQueryData<Folder[]>(documentKeys.folders(workspaceId)) ?? []
  const documents = qc.getQueryData<DocumentItem[]>(documentKeys.documents(workspaceId)) ?? []
  const gone = folderAndDescendants(buildTree(folders, documents), folderId)

  for (const document of documents) {
    if (document.folderId && gone.has(document.folderId)) {
      qc.removeQueries({ queryKey: documentKeys.document(workspaceId, document.id) })
    }
  }
  updateFolders(qc, workspaceId, (list) => list.filter((folder) => !gone.has(folder.id)))
  updateDocuments(qc, workspaceId, (list) =>
    list.filter((document) => !document.folderId || !gone.has(document.folderId)),
  )
  // The server removed them from everyone's "recently opened" too.
  void qc.invalidateQueries({ queryKey: documentKeys.recent() })
}

// ─── Documents ───────────────────────────────────────────────────────────────

export const UNTITLED_DOCUMENT = 'Untitled document'

export function useCreateDocument(workspaceId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { name: string; folderId: string | null }) =>
      documentsApi.create(workspaceId, input),
    onSuccess: (document) => storeDocument(qc, document),
  })
}

export function useRenameDocument(workspaceId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ documentId, name }: { documentId: string; name: string }) =>
      documentsApi.rename(workspaceId, documentId, name),
    onSuccess: (document) => {
      storeDocument(qc, document)
      void qc.invalidateQueries({ queryKey: documentKeys.recent() })
    },
  })
}

/** Shows at once and changes back on failure, like useMoveFolder. */
export function useMoveDocument(workspaceId: string) {
  const qc = useQueryClient()
  const setFolder = (documentId: string, folderId: string | null) => {
    updateDocuments(qc, workspaceId, (list) =>
      list.map((document) => (document.id === documentId ? { ...document, folderId } : document)),
    )
    qc.setQueryData<DocumentItem>(documentKeys.document(workspaceId, documentId), (document) =>
      document ? { ...document, folderId } : document,
    )
  }

  return useMutation({
    mutationFn: ({ documentId, folderId }: { documentId: string; folderId: string | null }) =>
      documentsApi.move(workspaceId, documentId, folderId),
    onMutate: async ({ documentId, folderId }) => {
      await qc.cancelQueries({ queryKey: documentKeys.documents(workspaceId), exact: true })
      const before = qc
        .getQueryData<DocumentItem[]>(documentKeys.documents(workspaceId))
        ?.find((document) => document.id === documentId)
      setFolder(documentId, folderId)
      return { previousFolderId: before ? before.folderId : undefined }
    },
    onError: (_error, { documentId }, context) => {
      if (context?.previousFolderId !== undefined) setFolder(documentId, context.previousFolderId)
    },
    onSuccess: (document) => storeDocument(qc, document),
  })
}

export function useDeleteDocument(workspaceId: string) {
  return useMutation({
    mutationFn: (documentId: string) => documentsApi.remove(workspaceId, documentId),
  })
}

export function forgetDocument(qc: QueryClient, workspaceId: string, documentId: string) {
  qc.removeQueries({ queryKey: documentKeys.document(workspaceId, documentId) })
  updateDocuments(qc, workspaceId, (list) => list.filter((document) => document.id !== documentId))
  void qc.invalidateQueries({ queryKey: documentKeys.recent() })
}

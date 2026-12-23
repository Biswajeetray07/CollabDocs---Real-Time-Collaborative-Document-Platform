import { useMemo, useState, type ReactNode } from 'react'
import { useMatch, useNavigate } from 'react-router'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { useNavWorkspaceId } from '@/features/workspaces/last-workspace'
import { workspaceQueryOptions } from '@/features/workspaces/queries'
import { isApiError } from '@/lib/api/api-error'
import { DocumentActionsContext, type DocumentActions } from '../document-actions-context'
import { documentTypes } from '../document-types'
import {
  forgetDocument,
  forgetFolder,
  useCreateDocument,
  useCreateFolder,
  useDeleteDocument,
  useDeleteFolder,
  useMoveDocument,
  useMoveFolder,
  useRenameDocument,
  useRenameFolder,
} from '../hooks'
import { canEditStructure, documentUrl, folderUrl, type NewDocumentState } from '../paths'
import { documentKeys, useWorkspaceTree } from '../queries'
import {
  checkItemName,
  countContents,
  documentNameTaken,
  folderAndDescendants,
  folderNameTaken,
  freeDocumentName,
} from '../tree'
import type { DocumentItem, DocumentType, Folder, TreeItem } from '../types'
import { MoveDialog } from './move-dialog'
import { NameDialog } from './name-dialog'

/** "Design", or "the workspace root", for messages about where something went. */
function placeName(queryClient: QueryClient, workspaceId: string, folderId: string | null) {
  if (!folderId) return 'the workspace root'
  return (
    queryClient
      .getQueryData<Folder[]>(documentKeys.folders(workspaceId))
      ?.find((folder) => folder.id === folderId)?.name ?? 'the folder'
  )
}

type DialogState =
  | { type: 'create-folder'; parentFolderId: string | null }
  | { type: 'rename' | 'move' | 'delete'; target: TreeItem }
  | null

/**
 * Wraps the app shell. Inside a workspace URL it provides the create/rename/move/delete actions
 * and renders their dialogs once; elsewhere it provides null.
 */
export function DocumentActionsProvider({ children }: { children: ReactNode }) {
  // The navigation's workspace: the tree's actions work on Home too.
  const workspaceId = useNavWorkspaceId()
  const navigate = useNavigate()
  const toast = useToast()
  const [dialog, setDialog] = useState<DialogState>(null)

  const workspace = useQuery({
    ...workspaceQueryOptions(workspaceId ?? ''),
    enabled: workspaceId !== null,
  })
  const queryClient = useQueryClient()
  const { mutateAsync: createDocumentAsync, isPending: creatingDocument } = useCreateDocument(
    workspaceId ?? '',
  )
  // Drag-and-drop moves have their own mutations, so their errors never show in the dialog.
  const { mutateAsync: moveFolderAsync } = useMoveFolder(workspaceId ?? '')
  const { mutateAsync: moveDocumentAsync } = useMoveDocument(workspaceId ?? '')
  const canEdit = canEditStructure(workspace.data?.role)

  const value = useMemo<DocumentActions | null>(() => {
    if (!workspaceId) return null

    // "Untitled document", or "Untitled document 2"... when that name is taken in the folder.
    const untitledName = (folderId: string | null, type: DocumentType) =>
      freeDocumentName(
        queryClient.getQueryData<DocumentItem[]>(documentKeys.documents(workspaceId)) ?? [],
        folderId,
        documentTypes[type].untitled,
      )

    // An arrow function (not a hoisted declaration), so it keeps the workspaceId check above.
    const createUntitled = async (folderId: string | null, type: DocumentType) => {
      try {
        return await createDocumentAsync({ name: untitledName(folderId, type), folderId, type })
      } catch (error) {
        // Someone else took that name a moment ago: reload the list and pick the next one.
        if (!(isApiError(error) && error.status === 409)) throw error
        await queryClient.refetchQueries({
          queryKey: documentKeys.documents(workspaceId),
          exact: true,
        })
        return createDocumentAsync({ name: untitledName(folderId, type), folderId, type })
      }
    }

    return {
      workspaceId,
      canEdit,
      creatingDocument,
      createDocument: (folderId, type = 'DOCUMENT') => {
        if (creatingDocument) return
        createUntitled(folderId, type).then(
          (document) => {
            const state: NewDocumentState = { justCreated: true }
            navigate(documentUrl(workspaceId, document.id), { state })
          },
          (error: unknown) => toast.error("Couldn't create the document", describeError(error)),
        )
      },
      createFolder: (parentFolderId) => setDialog({ type: 'create-folder', parentFolderId }),
      rename: (target) => setDialog({ type: 'rename', target }),
      move: (target) => setDialog({ type: 'move', target }),
      moveTo: (target, folderId) => {
        const where = placeName(queryClient, workspaceId, folderId)
        // mutateAsync (not mutate): each drop gets its own outcome, even when several overlap.
        const moving =
          target.kind === 'folder'
            ? moveFolderAsync({ folderId: target.item.id, parentFolderId: folderId })
            : moveDocumentAsync({ documentId: target.item.id, folderId })
        moving.then(
          () => toast.success(`Moved to ${where}`, target.item.name),
          (error: unknown) =>
            toast.error(`Couldn't move “${target.item.name}”`, describeError(error)),
        )
      },
      remove: (target) => setDialog({ type: 'delete', target }),
    }
  }, [
    workspaceId,
    canEdit,
    creatingDocument,
    createDocumentAsync,
    moveFolderAsync,
    moveDocumentAsync,
    queryClient,
    navigate,
    toast,
  ])

  return (
    <DocumentActionsContext value={value}>
      {children}
      {workspaceId && (
        <WorkspaceDialogs
          workspaceId={workspaceId}
          dialog={dialog}
          onClose={() => setDialog(null)}
        />
      )}
    </DocumentActionsContext>
  )
}

function WorkspaceDialogs({
  workspaceId,
  dialog,
  onClose,
}: {
  workspaceId: string
  dialog: DialogState
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const toast = useToast()
  const { tree } = useWorkspaceTree(workspaceId)
  const viewingDocument = useMatch('/w/:workspaceId/d/:documentId')?.params.documentId
  const viewingFolder = useMatch('/w/:workspaceId/f/:folderId')?.params.folderId

  const createFolder = useCreateFolder(workspaceId)
  const renameFolder = useRenameFolder(workspaceId)
  const renameDocument = useRenameDocument(workspaceId)
  const moveFolder = useMoveFolder(workspaceId)
  const moveDocument = useMoveDocument(workspaceId)
  const deleteFolder = useDeleteFolder(workspaceId)
  const deleteDocument = useDeleteDocument(workspaceId)

  const mutations = [
    createFolder,
    renameFolder,
    renameDocument,
    moveFolder,
    moveDocument,
    deleteFolder,
    deleteDocument,
  ]
  const pending = mutations.some((mutation) => mutation.isPending)

  function close() {
    for (const mutation of mutations) if (!mutation.isPending) mutation.reset()
    onClose()
  }

  const target = dialog && dialog.type !== 'create-folder' ? dialog.target : null
  const errorOf = (...list: { error: Error | null }[]) => {
    const error = list.find((mutation) => mutation.error)?.error
    return error ? describeError(error) : null
  }

  // ─── Create / rename ───────────────────────────────────────────────────────

  function submitName(name: string) {
    if (dialog?.type === 'create-folder') {
      createFolder.mutate(
        { name, parentFolderId: dialog.parentFolderId },
        {
          onSuccess: (folder) => {
            close()
            toast.success('Folder created', folder.name)
          },
        },
      )
    } else if (dialog?.type === 'rename' && dialog.target.kind === 'folder') {
      renameFolder.mutate({ folderId: dialog.target.item.id, name }, { onSuccess: close })
    } else if (dialog?.type === 'rename') {
      renameDocument.mutate({ documentId: dialog.target.item.id, name }, { onSuccess: close })
    }
  }

  function validateName(name: string): string | undefined {
    if (!dialog || dialog.type === 'move' || dialog.type === 'delete') return undefined
    const isFolder = dialog.type === 'create-folder' || dialog.target.kind === 'folder'
    const problem = checkItemName(name, isFolder ? 'folder' : 'document')
    if (problem || !tree) return problem

    if (dialog.type === 'create-folder') {
      return folderNameTaken(tree, dialog.parentFolderId, name)
        ? 'A folder with this name is already here.'
        : undefined
    }
    const { target } = dialog
    if (target.kind === 'folder') {
      return folderNameTaken(tree, target.item.parentFolderId, name, target.item.id)
        ? 'A folder with this name is already here.'
        : undefined
    }
    return documentNameTaken(tree, target.item.folderId, name, target.item.id)
      ? 'A document with this name is already here.'
      : undefined
  }

  // ─── Move ──────────────────────────────────────────────────────────────────

  function submitMove(folderId: string | null) {
    if (!target) return
    const where = placeName(queryClient, workspaceId, folderId)
    const onSuccess = () => {
      close()
      toast.success(`Moved to ${where}`, target.item.name)
    }
    if (target.kind === 'folder') {
      moveFolder.mutate({ folderId: target.item.id, parentFolderId: folderId }, { onSuccess })
    } else {
      moveDocument.mutate({ documentId: target.item.id, folderId }, { onSuccess })
    }
  }

  // ─── Delete ────────────────────────────────────────────────────────────────

  function confirmDelete() {
    if (!target) return

    if (target.kind === 'document') {
      const { id, folderId } = target.item
      deleteDocument.mutate(id, {
        onSuccess: () => {
          close()
          // Leave its page first, then forget it, so nothing asks the server for it again.
          if (viewingDocument === id) navigate(folderUrl(workspaceId, folderId), { replace: true })
          forgetDocument(queryClient, workspaceId, id)
          toast.success('Document deleted')
        },
      })
      return
    }

    const folder = target.item
    const gone = tree ? folderAndDescendants(tree, folder.id) : new Set([folder.id])
    const viewedDocumentFolder = viewingDocument
      ? queryClient
          .getQueryData<DocumentItem[]>(documentKeys.documents(workspaceId))
          ?.find((document) => document.id === viewingDocument)?.folderId
      : null
    deleteFolder.mutate(folder.id, {
      onSuccess: () => {
        close()
        const insideDeleted =
          (viewingFolder && gone.has(viewingFolder)) ||
          (viewedDocumentFolder && gone.has(viewedDocumentFolder))
        if (insideDeleted) {
          navigate(folderUrl(workspaceId, folder.parentFolderId), { replace: true })
        }
        forgetFolder(queryClient, workspaceId, folder.id)
        toast.success('Folder deleted', folder.name)
      },
    })
  }

  const deleteSummary = (() => {
    if (!target || target.kind !== 'folder' || !tree) return null
    const { subfolders, documents } = countContents(tree, target.item.id)
    if (subfolders === 0 && documents === 0) return 'The folder is empty.'
    const parts = [
      subfolders > 0 && `${subfolders} subfolder${subfolders === 1 ? '' : 's'}`,
      documents > 0 && `${documents} document${documents === 1 ? '' : 's'}`,
    ].filter(Boolean)
    return `This also deletes ${parts.join(' and ')} inside it, with their comments and history.`
  })()

  return (
    <>
      <NameDialog
        open={dialog?.type === 'create-folder' || dialog?.type === 'rename'}
        onClose={close}
        title={
          dialog?.type === 'create-folder'
            ? 'New folder'
            : target?.kind === 'folder'
              ? 'Rename folder'
              : 'Rename document'
        }
        label={target?.kind === 'document' ? 'Document name' : 'Folder name'}
        submitLabel={dialog?.type === 'create-folder' ? 'Create folder' : 'Rename'}
        initialName={dialog?.type === 'rename' ? dialog.target.item.name : ''}
        pending={pending}
        error={errorOf(createFolder, renameFolder, renameDocument)}
        validate={validateName}
        onSubmit={submitName}
      />

      <MoveDialog
        open={dialog?.type === 'move'}
        onClose={close}
        target={dialog?.type === 'move' ? dialog.target : null}
        tree={tree}
        pending={pending}
        error={errorOf(moveFolder, moveDocument)}
        onMove={submitMove}
      />

      <ConfirmDialog
        open={dialog?.type === 'delete'}
        onClose={close}
        onConfirm={confirmDelete}
        tone="danger"
        title={target ? `Delete “${target.item.name}”?` : 'Delete?'}
        description={
          <>
            {deleteSummary && <span className="block">{deleteSummary}</span>}
            <span className="block">There is no trash and no undo.</span>
          </>
        }
        confirmLabel="Delete permanently"
        pending={pending}
        error={errorOf(deleteFolder, deleteDocument)}
      />
    </>
  )
}

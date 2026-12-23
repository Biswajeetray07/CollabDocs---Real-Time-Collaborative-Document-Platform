import { lazy, Suspense, useState, type ReactNode } from 'react'
import { HistoryIcon, TrashIcon, UndoIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Notice } from '@/components/ui/notice'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import type { DocumentType } from '@/features/documents/types'
import { isApiError } from '@/lib/api/api-error'
import { formatDateTime } from '@/lib/format'
import { useDeleteVersion, useRestoreVersion } from '../hooks'
import { versionAuthor, versionTitle } from '../labels'
import { useVersion } from '../queries'

/** The read-only renderers come with their screen's code, loaded only when needed. */
const StaticDocument = lazy(() => import('@/features/editor/components/static-document'))
const StaticRoadmap = lazy(() => import('@/features/roadmap/components/static-roadmap'))

interface VersionPreviewProps {
  workspaceId: string
  documentId: string
  type: DocumentType
  versionNumber: number
  /** Your permission allows editing (restoring). */
  canRestore: boolean
  /** You are a workspace owner or admin (deleting versions). */
  canDelete: boolean
  /** Back to the current document. */
  onExit: () => void
}

/** An older version shown read-only in place of the document, with Restore and Delete. */
export function VersionPreview({
  workspaceId,
  documentId,
  type,
  versionNumber,
  canRestore,
  canDelete,
  onExit,
}: VersionPreviewProps) {
  const query = useVersion(workspaceId, documentId, versionNumber)
  const restore = useRestoreVersion(workspaceId, documentId)
  const remove = useDeleteVersion(workspaceId, documentId)
  const [confirming, setConfirming] = useState<'restore' | 'delete' | null>(null)
  const toast = useToast()
  const version = query.data

  function closeConfirm() {
    if (restore.isPending || remove.isPending) return
    setConfirming(null)
    restore.reset()
    remove.reset()
  }

  function confirmDelete() {
    remove.mutate(versionNumber, {
      onSuccess: () => {
        setConfirming(null)
        toast.success(`Version ${versionNumber} deleted`)
        onExit()
      },
    })
  }

  function confirmRestore() {
    restore.mutate(versionNumber, {
      onSuccess: (result) => {
        setConfirming(null)
        toast.success(
          `Version ${versionNumber} restored`,
          `Saved as version ${result.version.versionNumber}. Everyone editing sees it now.`,
        )
        onExit()
      },
    })
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="sticky top-14 z-20 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-card bg-amber-wash px-4 py-3 ring-1 ring-amber-line ring-inset">
        <HistoryIcon className="size-5 shrink-0 text-amber-deep" />
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="truncate text-ui font-semibold text-ink-strong">
            Viewing {version ? versionTitle(version) : `version ${versionNumber}`}
            <span className="ml-2 font-mono text-caption font-normal text-ink-muted">
              v{versionNumber}
            </span>
          </p>
          {version && (
            <p className="truncate text-caption text-ink-muted">
              {versionAuthor(version)} · {formatDateTime(version.createdAt)} · read-only
            </p>
          )}
        </div>
        <div className="flex items-center gap-1">
          {canDelete && version && (
            <Button
              variant="ghost"
              size="sm"
              icon={<TrashIcon className="size-4" />}
              onClick={() => setConfirming('delete')}
            >
              Delete
            </Button>
          )}
          {canRestore && version && (
            <Button
              size="sm"
              icon={<UndoIcon className="size-4" />}
              onClick={() => setConfirming('restore')}
            >
              Restore this version
            </Button>
          )}
          <Button variant="secondary" size="sm" onClick={onExit}>
            Back to current
          </Button>
        </div>
      </div>

      {query.isPending ? (
        <VersionLoading />
      ) : query.isError ? (
        isApiError(query.error) && query.error.status === 404 ? (
          <Notice tone="warning" title="This version isn't here">
            It may have been deleted. Choose another one from the list.
          </Notice>
        ) : (
          <QueryError
            what="this version"
            error={query.error}
            onRetry={() => void query.refetch()}
            retrying={query.isFetching}
          />
        )
      ) : (
        <Suspense fallback={<VersionLoading />}>
          {type === 'ROADMAP' ? (
            <StaticRoadmap key={versionNumber} content={query.data.content} />
          ) : (
            <Paper>
              <StaticDocument key={versionNumber} content={query.data.content} />
            </Paper>
          )}
        </Suspense>
      )}

      <ConfirmDialog
        open={confirming === 'delete'}
        onClose={closeConfirm}
        onConfirm={confirmDelete}
        tone="danger"
        title={`Delete version ${versionNumber}?`}
        description={
          <>
            {version ? `"${versionTitle(version)}"` : 'This version'} is removed from the history
            for everyone. This can't be undone. The current document doesn't change.
          </>
        }
        confirmLabel="Delete"
        pending={remove.isPending}
        error={remove.isError ? describeError(remove.error) : null}
      />

      <ConfirmDialog
        open={confirming === 'restore'}
        onClose={closeConfirm}
        onConfirm={confirmRestore}
        title={`Restore version ${versionNumber}?`}
        description={
          type === 'ROADMAP' ? (
            <>
              The roadmap becomes this version for everyone editing it, progress included. The
              current board is kept as the automatic version, so you can go back to it.
            </>
          ) : (
            <>
              The document becomes this version for everyone editing it. Its current text is kept as
              the automatic version, so you can go back to it. Comments stay, but those on the text
              move to "Original text removed".
            </>
          )
        }
        confirmLabel="Restore"
        pending={restore.isPending}
        error={restore.isError ? describeError(restore.error) : null}
      />
    </div>
  )
}

function VersionLoading() {
  return (
    <Paper>
      <div className="flex min-h-[40svh] items-center justify-center text-ink-faint">
        <Spinner className="size-5" label="Loading the version" />
      </div>
    </Paper>
  )
}

function Paper({ children }: { children: ReactNode }) {
  return (
    // The same page card as the live editor (document-editor.tsx), so switching doesn't jump.
    <div className="min-h-[50svh] rounded-panel border border-line-soft bg-canvas px-6 pt-6 pb-12 sm:px-10">
      {children}
    </div>
  )
}

import { useState } from 'react'
import { PenIcon, PlusIcon, TrashIcon } from '@/components/icons'
import { Button, IconButton } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { Dialog } from '@/components/ui/dialog'
import { Tag } from '@/components/ui/tag'
import { describeError } from '@/features/auth/form-errors'
import { sourceSummary } from '../citations'
import { useSourceChanges } from '../hooks'
import { MAX_SOURCES, type PaperDetails, type PaperSource } from '../types'
import { SourceForm } from './source-form'

interface SourcesDialogProps {
  open: boolean
  onClose: () => void
  workspaceId: string
  documentId: string
  details: PaperDetails
  /** The keys of the sources the text cites. */
  cited: readonly string[]
  canEdit: boolean
}

/** Everything the paper can cite, to add to, correct and tidy up. */
export function SourcesDialog({
  open,
  onClose,
  workspaceId,
  documentId,
  details,
  cited,
  canEdit,
}: SourcesDialogProps) {
  const { sources, format } = details
  const [editing, setEditing] = useState<PaperSource | 'new' | null>(null)
  const [deleting, setDeleting] = useState<PaperSource | null>(null)
  const { remove } = useSourceChanges(workspaceId, documentId)

  const title = editing === null ? 'Sources' : editing === 'new' ? 'New source' : 'Edit source'

  function close() {
    setEditing(null)
    onClose()
  }

  function stopDeleting() {
    setDeleting(null)
    remove.reset()
  }

  return (
    <>
      <Dialog open={open} onClose={close} title={title} size="lg">
        {editing !== null ? (
          <SourceForm
            workspaceId={workspaceId}
            documentId={documentId}
            format={format}
            source={editing === 'new' ? undefined : editing}
            onSaved={() => setEditing(null)}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <div className="flex flex-col gap-4">
            {sources.length === 0 ? (
              <p className="text-ui text-ink-muted">
                No sources yet. Add the articles, books and web pages this paper uses.
              </p>
            ) : (
              <ul className="flex max-h-[55svh] flex-col divide-y divide-line-soft overflow-y-auto">
                {sources.map((source) => (
                  <li key={source.id} className="flex items-start gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <p className="text-ui font-medium wrap-anywhere text-ink-strong">
                        {source.title}
                      </p>
                      <p className="text-small text-ink-muted">{sourceSummary(source)}</p>
                    </div>
                    {!cited.includes(source.id) && <Tag tone="grey">Not cited</Tag>}
                    {canEdit && (
                      <div className="flex">
                        <IconButton
                          label={`Edit ${source.title}`}
                          size="sm"
                          onClick={() => setEditing(source)}
                        >
                          <PenIcon className="size-4" />
                        </IconButton>
                        <IconButton
                          label={`Delete ${source.title}`}
                          size="sm"
                          onClick={() => setDeleting(source)}
                        >
                          <TrashIcon className="size-4" />
                        </IconButton>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {canEdit && (
              <Button
                variant="secondary"
                size="sm"
                className="self-start"
                icon={<PlusIcon className="size-4" />}
                disabled={sources.length >= MAX_SOURCES}
                onClick={() => setEditing('new')}
              >
                Add source
              </Button>
            )}
          </div>
        )}
      </Dialog>

      <ConfirmDialog
        open={deleting !== null}
        onClose={stopDeleting}
        onConfirm={() => deleting && remove.mutate(deleting.id, { onSuccess: stopDeleting })}
        title="Delete this source?"
        description={
          deleting && cited.includes(deleting.id)
            ? 'The text cites it. Those citations will show a question mark until you change them.'
            : 'The text does not cite it.'
        }
        confirmLabel="Delete"
        tone="danger"
        pending={remove.isPending}
        error={remove.error ? describeError(remove.error) : null}
      />
    </>
  )
}

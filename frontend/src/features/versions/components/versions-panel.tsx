import { useMemo, useState, type FormEvent } from 'react'
import { HistoryIcon } from '@/components/icons'
import { SidePanel } from '@/components/layout/side-panel'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { Tag } from '@/components/ui/tag'
import { useToast } from '@/components/ui/toast-context'
import type { Tone } from '@/components/ui/tone'
import { describeError } from '@/features/auth/form-errors'
import { cn } from '@/lib/cn'
import { formatDateTime } from '@/lib/format'
import { useSaveVersion } from '../hooks'
import { versionAuthor, versionKindTags, versionTitle } from '../labels'
import { useVersionList } from '../queries'
import { MAX_SAVED_VERSIONS, MAX_VERSION_NAME_LENGTH } from '../types'

interface VersionsPanelProps {
  workspaceId: string
  documentId: string
  /** Your permission allows editing: saving versions (and restoring, in the preview). */
  canEdit: boolean
  /** The version being previewed; null: the current document. */
  selected: number | null
  onSelect: (versionNumber: number | null) => void
  /** In front; false while another panel is (it stays mounted, hidden). */
  active: boolean
  onClose: () => void
}

/** The document's saved versions, newest first; choosing one previews it in place. */
export function VersionsPanel({
  workspaceId,
  documentId,
  canEdit,
  selected,
  onSelect,
  active,
  onClose,
}: VersionsPanelProps) {
  const list = useVersionList(workspaceId, documentId)
  const versions = useMemo(() => list.data?.pages.flat() ?? [], [list.data])
  const knownIds = useMemo(() => new Set(versions.map((version) => version.id)), [versions])

  return (
    <SidePanel
      title="Version history"
      icon={<HistoryIcon className="size-5" />}
      active={active}
      onClose={onClose}
    >
      {canEdit && (
        <div className="flex shrink-0 flex-col gap-2 border-b border-line px-4 py-3">
          <SaveVersion workspaceId={workspaceId} documentId={documentId} knownIds={knownIds} />
          <p className="text-caption text-ink-muted">
            Keeps the latest {MAX_SAVED_VERSIONS} versions. Named ones are never removed.
          </p>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-3 py-3">
        <VersionRow
          selected={selected === null}
          onSelect={() => onSelect(null)}
          title="Current document"
          detail="What everyone is editing now"
        />

        {list.isPending ? (
          <div className="flex justify-center py-6 text-ink-faint">
            <Spinner className="size-5" label="Loading versions" />
          </div>
        ) : list.isError ? (
          <div className="px-1 py-2">
            <QueryError
              what="the versions"
              error={list.error}
              onRetry={() => void list.refetch()}
              retrying={list.isFetching}
            />
          </div>
        ) : versions.length === 0 ? (
          <p className="px-2 py-4 text-center text-small text-ink-muted">
            No versions yet.{' '}
            {canEdit
              ? 'Save one to come back to this point later.'
              : 'Versions appear here once someone saves one.'}
          </p>
        ) : (
          <ol className="flex flex-col gap-1">
            {versions.map((version) => (
              <li key={version.id}>
                <VersionRow
                  selected={selected === version.versionNumber}
                  onSelect={() => onSelect(version.versionNumber)}
                  title={versionTitle(version)}
                  number={version.versionNumber}
                  detail={`${versionAuthor(version)}, ${formatDateTime(version.createdAt)}`}
                  tag={versionKindTags[version.kind]}
                />
              </li>
            ))}
          </ol>
        )}

        {list.hasNextPage && (
          <div className="px-1 pt-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void list.fetchNextPage()}
              loading={list.isFetchingNextPage}
            >
              Show older
            </Button>
          </div>
        )}
      </div>
    </SidePanel>
  )
}

interface VersionRowProps {
  selected: boolean
  onSelect: () => void
  title: string
  detail: string
  number?: number
  tag?: { label: string; tone: Tone } | null
}

function VersionRow({ selected, onSelect, title, detail, number, tag }: VersionRowProps) {
  return (
    <button
      type="button"
      aria-current={selected || undefined}
      onClick={onSelect}
      className={cn(
        'flex w-full flex-col gap-0.5 rounded-field px-3 py-2 text-left transition-colors',
        // Teal: the version you are looking at.
        selected ? 'bg-sky-wash ring-1 ring-sky-line ring-inset' : 'hover:bg-surface-mist',
      )}
    >
      <span className="flex items-center gap-2">
        <span className="min-w-0 flex-1 truncate text-ui font-medium text-ink-strong">
          {title}
        </span>
        {tag && <Tag tone={tag.tone}>{tag.label}</Tag>}
        {number !== undefined && (
          <span className="font-mono text-caption text-ink-faint">v{number}</span>
        )}
      </span>
      <span className="truncate text-caption text-ink-muted">{detail}</span>
    </button>
  )
}

interface SaveVersionProps {
  workspaceId: string
  documentId: string
  /** Versions already in the list: getting one of them back means nothing had changed. */
  knownIds: ReadonlySet<string>
}

/** "Save version", with an optional name. */
function SaveVersion({ workspaceId, documentId, knownIds }: SaveVersionProps) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const save = useSaveVersion(workspaceId, documentId)
  const toast = useToast()

  function close() {
    setOpen(false)
    setName('')
    save.reset()
  }

  function submit(event: FormEvent) {
    event.preventDefault()
    // As the list stood when saving (it reloads afterwards).
    const known = knownIds
    save.mutate(name.trim(), {
      onSuccess: (version) => {
        if (known.has(version.id)) {
          toast.show({
            title: `No changes since version ${version.versionNumber}`,
            description: 'The current text is already saved.',
          })
        } else {
          toast.success(`Saved as version ${version.versionNumber}`)
        }
        close()
      },
    })
  }

  if (!open) {
    return (
      <Button variant="secondary" size="sm" onClick={() => setOpen(true)} className="w-full">
        Save current version
      </Button>
    )
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2">
      <label htmlFor="version-name" className="text-small font-medium text-ink-strong">
        Name <span className="font-normal text-ink-muted">(optional)</span>
      </label>
      <Input
        id="version-name"
        value={name}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            // Only the form closes, not the panel.
            event.stopPropagation()
            close()
          }
        }}
        maxLength={MAX_VERSION_NAME_LENGTH}
        placeholder="e.g. First draft"
        autoFocus
        disabled={save.isPending}
      />
      {save.isError && <p className="text-small text-coral-deep">{describeError(save.error)}</p>}
      <div className="flex justify-end gap-1">
        <Button variant="ghost" size="sm" onClick={close} disabled={save.isPending}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={save.isPending}>
          Save
        </Button>
      </div>
    </form>
  )
}

import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { FolderIcon, HomeIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Notice } from '@/components/ui/notice'
import { cn } from '@/lib/cn'
import { flattenFolders, folderAndDescendants, nameTakenAt, type Tree } from '../tree'
import type { TreeItem } from '../types'

interface MoveDialogProps {
  open: boolean
  onClose: () => void
  target: TreeItem | null
  tree: Tree | null
  pending: boolean
  error?: string | null
  /** null = workspace root. */
  onMove: (folderId: string | null) => void
}

/** Pick a destination folder for a folder or document. */
export function MoveDialog(props: MoveDialogProps) {
  const formId = useId()
  const { open, onClose, target, pending } = props

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={target ? `Move “${target.item.name}”` : 'Move'}
      description="Choose where it should go."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={pending}>
            Move here
          </Button>
        </>
      }
    >
      {target && props.tree && (
        <MoveForm id={formId} {...props} target={target} tree={props.tree} />
      )}
    </Dialog>
  )
}

function MoveForm({
  id,
  target,
  tree,
  pending,
  error,
  onMove,
}: MoveDialogProps & { id: string; target: TreeItem; tree: Tree }) {
  const currentParent =
    target.kind === 'folder' ? target.item.parentFolderId : target.item.folderId
  const [selected, setSelected] = useState<string | null>(currentParent)
  const [problem, setProblem] = useState<string | null>(null)

  // A folder cannot go into itself or anything below it.
  const blocked =
    target.kind === 'folder' ? folderAndDescendants(tree, target.item.id) : new Set<string>()
  const options = flattenFolders(tree)
  // Places that already hold a folder (or document) with this name cannot take it.
  const nameInUse = (folderId: string | null) => nameTakenAt(tree, target, folderId)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    if (selected === currentParent) {
      setProblem("It's already there. Pick another folder.")
      return
    }
    if (nameInUse(selected)) {
      setProblem(
        `There's already a ${target.kind} named “${target.item.name}” there. Rename one of them first, or pick another folder.`,
      )
      return
    }
    setProblem(null)
    onMove(selected)
  }

  return (
    <form id={id} noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
      {(problem ?? error) && <Notice tone="error">{problem ?? error}</Notice>}
      <fieldset className="flex max-h-72 flex-col gap-0.5 overflow-y-auto rounded-field p-1 ring-1 ring-line ring-inset">
        <legend className="sr-only">Destination</legend>
        <Option
          label="Workspace root"
          icon={<HomeIcon className="size-4" />}
          depth={0}
          checked={selected === null}
          current={currentParent === null}
          nameInUse={nameInUse(null)}
          onSelect={() => setSelected(null)}
        />
        {options.map(({ folder, depth }) => (
          <Option
            key={folder.id}
            label={folder.name}
            icon={<FolderIcon className="size-4" />}
            depth={depth + 1}
            checked={selected === folder.id}
            current={currentParent === folder.id}
            nameInUse={!blocked.has(folder.id) && nameInUse(folder.id)}
            disabled={blocked.has(folder.id)}
            onSelect={() => setSelected(folder.id)}
          />
        ))}
      </fieldset>
    </form>
  )
}

interface OptionProps {
  label: string
  icon: ReactNode
  depth: number
  checked: boolean
  current: boolean
  /** Something of the same kind there already has this name. */
  nameInUse?: boolean
  disabled?: boolean
  onSelect: () => void
}

function Option({
  label,
  icon,
  depth,
  checked,
  current,
  nameInUse = false,
  disabled = false,
  onSelect,
}: OptionProps) {
  const unavailable = disabled || nameInUse

  return (
    <label
      style={{ paddingLeft: `${0.625 + depth * 1}rem` }}
      className={cn(
        'flex h-9 shrink-0 items-center gap-2 rounded-chip pr-2.5 text-ui has-[input:focus-visible]:ring-2 has-[input:focus-visible]:ring-sky',
        unavailable
          ? 'cursor-not-allowed text-ink-faint'
          : 'cursor-pointer text-ink hover:bg-surface-soft',
        checked && 'bg-sky-wash text-sky-deep hover:bg-sky-wash',
      )}
    >
      <input
        type="radio"
        name="move-destination"
        className="sr-only"
        checked={checked}
        disabled={unavailable}
        onChange={onSelect}
      />
      <span className="shrink-0 text-ink-faint">{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {current ? (
        <span className="font-mono text-micro text-ink-faint uppercase">Current</span>
      ) : (
        nameInUse && (
          <span className="font-mono text-micro text-amber-deep uppercase">Name in use</span>
        )
      )}
    </label>
  )
}

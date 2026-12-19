import { useRef, useState, type KeyboardEvent } from 'react'
import { useToast } from '@/components/ui/toast-context'
import { describeError } from '@/features/auth/form-errors'
import { useRenameDocument } from '../hooks'
import { useWorkspaceTree } from '../queries'
import { documentNameTaken } from '../tree'
import type { DocumentItem } from '../types'

interface DocumentTitleProps {
  document: DocumentItem
  canEdit: boolean
  /** Start in edit mode with the name selected (a document that was just created). */
  startEditing?: boolean
}

/**
 * The document's name as the page heading. Editors click it to rename in place: Enter or
 * leaving the field saves, Esc cancels. Render it keyed by document id.
 */
export function DocumentTitle({ document, canEdit, startEditing = false }: DocumentTitleProps) {
  const toast = useToast()
  const rename = useRenameDocument(document.workspaceId)
  const { tree } = useWorkspaceTree(document.workspaceId)
  const [editing, setEditing] = useState(canEdit && startEditing)
  const [draft, setDraft] = useState(document.name)
  // Esc closes the field; the blur that follows must not save.
  const cancelled = useRef(false)

  // While the new name is being saved, show it instead of the old one.
  const shownName = rename.isPending ? (rename.variables?.name ?? document.name) : document.name

  function begin() {
    cancelled.current = false
    setDraft(document.name)
    setEditing(true)
  }

  function save() {
    if (cancelled.current) return
    setEditing(false)
    // An emptied field puts the old name back; the input already caps the length at 100.
    const name = draft.trim()
    if (!name || name === document.name) return
    if (tree && documentNameTaken(tree, document.folderId, name, document.id)) {
      toast.error(
        "Couldn't rename the document",
        `A document named “${name}” is already in this folder.`,
      )
      return
    }
    rename.mutate(
      { documentId: document.id, name },
      { onError: (error) => toast.error("Couldn't rename the document", describeError(error)) },
    )
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'Enter') {
      event.preventDefault()
      event.currentTarget.blur()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      cancelled.current = true
      setEditing(false)
    }
  }

  const headingClass = 'text-title wrap-break-word'

  if (!canEdit) return <h1 className={headingClass}>{document.name}</h1>

  if (editing) {
    return (
      <h1 className={headingClass}>
        <input
          aria-label="Document name"
          autoFocus
          maxLength={100}
          value={draft}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={handleKeyDown}
          onBlur={save}
          className="w-full rounded-field bg-transparent px-1 -mx-1 outline-none ring-2 ring-sky-line"
        />
      </h1>
    )
  }

  return (
    <h1 className={headingClass}>
      <button
        type="button"
        onClick={begin}
        title="Rename"
        className="-mx-1 max-w-full rounded-field px-1 text-left wrap-break-word hover:bg-surface-soft focus-visible:bg-surface-soft"
      >
        {shownName}
      </button>
    </h1>
  )
}

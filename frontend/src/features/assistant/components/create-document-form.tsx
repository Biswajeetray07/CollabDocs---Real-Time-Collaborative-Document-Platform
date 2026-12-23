import { useId, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { describeError } from '@/features/auth/form-errors'
import { documentTypes } from '@/features/documents/document-types'
import { useCreateDocument } from '@/features/documents/hooks'
import { documentUrl } from '@/features/documents/paths'
import { useWorkspaceTree } from '@/features/documents/queries'
import { checkItemName, documentNameTaken, flattenFolders } from '@/features/documents/tree'
import { isApiError } from '@/lib/api/api-error'
import { fillWhenOpened } from '../editor-bridge'

const ROOT = ''

/** A leading "# Title" line: the new document's name rather than its first line. */
function splitTitle(markdown: string): { heading: string | null; body: string } {
  const match = /^\s*#[ \t]+(.+)(?:\n|$)/.exec(markdown)
  return match
    ? { heading: match[1].trim(), body: markdown.slice(match[0].length).trimStart() }
    : { heading: null, body: markdown }
}

interface CreateDocumentFormProps {
  workspaceId: string
  /** The answer: the new document's content. */
  markdown: string
  /** The name the agent proposed, if it did. */
  proposedTitle?: string
  onCancel: () => void
  /** Created: the form closes and the answer links to the new document. */
  onCreated: (document: { id: string; name: string }) => void
}

/**
 * The approval step for "Create document": the user checks the name and picks the folder;
 * nothing is created before they press Create. The document then opens and the answer is put
 * into it (editor-bridge.ts fillWhenOpened).
 */
export function CreateDocumentForm({
  workspaceId,
  markdown,
  proposedTitle,
  onCancel,
  onCreated,
}: CreateDocumentFormProps) {
  const formId = useId()
  const navigate = useNavigate()
  const { tree } = useWorkspaceTree(workspaceId)
  const create = useCreateDocument(workspaceId)

  const { heading, body } = splitTitle(markdown)
  // The heading is dropped from the content only when it is the document's name.
  const headingIsName =
    heading !== null && (!proposedTitle || heading.toLowerCase() === proposedTitle.toLowerCase())
  const [name, setName] = useState(() =>
    (proposedTitle ?? heading ?? documentTypes.DOCUMENT.untitled).slice(0, 100),
  )
  const [folderId, setFolderId] = useState(ROOT)
  const [problem, setProblem] = useState<string | null>(null)

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (create.isPending) return
    const folder = folderId === ROOT ? null : folderId
    const nameProblem = checkItemName(name, 'document')
    if (nameProblem) {
      setProblem(nameProblem)
      return
    }
    if (tree && documentNameTaken(tree, folder, name.trim())) {
      setProblem(`There's already a document named “${name.trim()}” there. Pick another name.`)
      return
    }
    setProblem(null)
    const created = await create
      .mutateAsync({ name: name.trim(), folderId: folder })
      .catch((error: unknown) => {
        setProblem(
          isApiError(error) && error.status === 409
            ? `There's already a document named “${name.trim()}” there. Pick another name.`
            : describeError(error),
        )
        return null
      })
    if (!created) return
    fillWhenOpened(created.id, headingIsName ? body : markdown)
    onCreated({ id: created.id, name: created.name })
    navigate(documentUrl(workspaceId, created.id))
  }

  return (
    <form
      onSubmit={(event) => void handleSubmit(event)}
      noValidate
      aria-label="Create a document from this answer"
      className="flex flex-col gap-3 rounded-card bg-surface-soft p-3 ring-1 ring-line-soft ring-inset"
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${formId}-name`} className="text-caption font-medium text-ink-strong">
          Name
        </label>
        <Input
          id={`${formId}-name`}
          value={name}
          maxLength={100}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={problem ? true : undefined}
          className="h-9 text-small"
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={`${formId}-folder`} className="text-caption font-medium text-ink-strong">
          Folder
        </label>
        <select
          id={`${formId}-folder`}
          value={folderId}
          onChange={(event) => setFolderId(event.target.value)}
          className="h-9 rounded-field bg-canvas px-2.5 text-small text-ink-strong ring-1 ring-line ring-inset hover:ring-line-strong focus-visible:ring-2 focus-visible:ring-sky focus-visible:outline-none"
        >
          <option value={ROOT}>Workspace root</option>
          {tree &&
            flattenFolders(tree).map(({ folder, depth }) => (
              <option key={folder.id} value={folder.id}>
                {'\u00a0\u00a0'.repeat(depth + 1) + folder.name}
              </option>
            ))}
        </select>
      </div>
      {problem && (
        <p role="alert" className="text-caption text-coral-deep">
          {problem}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={onCancel} disabled={create.isPending}>
          Cancel
        </Button>
        <Button size="sm" type="submit" loading={create.isPending}>
          Create and open
        </Button>
      </div>
    </form>
  )
}

import { useId, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { TextField } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import {
  describeError,
  isFieldValidationError,
  serverFieldErrors,
} from '@/features/auth/form-errors'
import { useCreateWorkspace } from '../hooks'
import { checkWorkspaceName } from '../permissions'

interface CreateWorkspaceDialogProps {
  open: boolean
  onClose: () => void
  /** Runs after the new workspace opened (e.g. to close the mobile navigation). */
  onCreated?: () => void
}

/** Name a new workspace; on success it opens straight away. */
export function CreateWorkspaceDialog({ open, onClose, onCreated }: CreateWorkspaceDialogProps) {
  const formId = useId()
  const navigate = useNavigate()
  const create = useCreateWorkspace()

  function close() {
    create.reset()
    onClose()
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Create a workspace"
      description="A shared space for your team's documents. You'll be its owner."
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={create.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={create.isPending}>
            Create workspace
          </Button>
        </>
      }
    >
      {/* Mounted only while open, so every opening starts with an empty form. */}
      <CreateWorkspaceForm
        id={formId}
        pending={create.isPending}
        error={create.error}
        onSubmit={(name, onFieldError) =>
          create.mutate(
            { name },
            {
              onSuccess: (workspace) => {
                onClose()
                navigate(`/w/${workspace.id}`)
                onCreated?.()
              },
              onError: (error) => onFieldError(serverFieldErrors(error, { name: 'name' }).name),
            },
          )
        }
      />
    </Dialog>
  )
}

interface CreateWorkspaceFormProps {
  id: string
  pending: boolean
  error: Error | null
  onSubmit: (name: string, onFieldError: (message: string | undefined) => void) => void
}

function CreateWorkspaceForm({ id, pending, error, onSubmit }: CreateWorkspaceFormProps) {
  const [name, setName] = useState('')
  const [nameError, setNameError] = useState<string>()

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    const problem = checkWorkspaceName(name)
    setNameError(problem)
    if (!problem) onSubmit(name.trim(), setNameError)
  }

  return (
    <form id={id} noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
      {error && !isFieldValidationError(error) && (
        <Notice tone="error">{describeError(error)}</Notice>
      )}
      <TextField
        label="Workspace name"
        name="workspace-name"
        autoComplete="off"
        autoFocus
        maxLength={100}
        placeholder="e.g. Marketing team"
        value={name}
        error={nameError}
        onChange={(event) => {
          setName(event.target.value)
          setNameError(undefined)
        }}
      />
    </form>
  )
}

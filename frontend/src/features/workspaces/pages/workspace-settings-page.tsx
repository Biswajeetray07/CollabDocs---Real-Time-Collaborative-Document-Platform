import { useId, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Eyebrow } from '@/components/ui/eyebrow'
import { TextField } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import { SettingsSection } from '@/components/ui/settings-section'
import { TextLink } from '@/components/ui/text-link'
import {
  describeError,
  isFieldValidationError,
  serverFieldErrors,
} from '@/features/auth/form-errors'
import { LeaveWorkspaceSection } from '@/features/members/components/leave-workspace-section'
import { useDocumentTitle } from '@/lib/document-title'
import { RoleTag } from '../components/role-tag'
import { useDeleteWorkspace, useRenameWorkspace } from '../hooks'
import { canDeleteWorkspace, canRenameWorkspace, checkWorkspaceName } from '../permissions'
import { useCurrentWorkspace } from '../queries'
import type { WorkspaceDetail } from '../types'

/** /w/:workspaceId/settings: rename (owner, admin) and delete (owner). */
export default function WorkspaceSettingsPage() {
  const workspace = useCurrentWorkspace()
  useDocumentTitle('Settings', workspace.name)

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-8">
      <div className="flex flex-col gap-2">
        <TextLink to=".." relative="path" className="self-start text-small">
          ← {workspace.name}
        </TextLink>
        <Eyebrow tone="sky">Workspace settings</Eyebrow>
        <h1 className="text-title">Settings</h1>
      </div>

      <SettingsSection
        title="General"
        description={
          <>
            The name everyone in the workspace sees. Your role:{' '}
            <RoleTag role={workspace.role} className="align-middle" />
          </>
        }
      >
        {/* Keyed by the saved name: a rename anywhere starts the form afresh. */}
        <RenameForm key={workspace.name} workspace={workspace} />
      </SettingsSection>

      <LeaveWorkspaceSection workspace={workspace} />

      {canDeleteWorkspace(workspace.role) && (
        <SettingsSection
          tone="danger"
          title="Delete workspace"
          description="Permanent. There is no trash and no undo."
        >
          <DeleteWorkspace workspace={workspace} />
        </SettingsSection>
      )}
    </div>
  )
}

function RenameForm({ workspace }: { workspace: WorkspaceDetail }) {
  const rename = useRenameWorkspace(workspace.id)
  const [name, setName] = useState(workspace.name)
  const [nameError, setNameError] = useState<string>()
  const allowed = canRenameWorkspace(workspace.role)
  const changed = name.trim() !== workspace.name

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!allowed || !changed || rename.isPending) return
    const problem = checkWorkspaceName(name)
    setNameError(problem)
    if (problem) return

    rename.mutate(
      { name: name.trim() },
      { onError: (error) => setNameError(serverFieldErrors(error, { name: 'name' }).name) },
    )
  }

  return (
    <form noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
      {rename.error && !isFieldValidationError(rename.error) && (
        <Notice tone="error">{describeError(rename.error)}</Notice>
      )}
      <TextField
        label="Workspace name"
        name="workspace-name"
        autoComplete="off"
        maxLength={100}
        disabled={!allowed}
        hint={allowed ? undefined : 'Only owners and admins can rename the workspace.'}
        value={name}
        error={nameError}
        onChange={(event) => {
          setName(event.target.value)
          setNameError(undefined)
        }}
      />
      {allowed && (
        <div className="flex items-center gap-3">
          <Button type="submit" loading={rename.isPending} disabled={!changed}>
            Save changes
          </Button>
          {changed && (
            <Button
              variant="ghost"
              disabled={rename.isPending}
              onClick={() => {
                setName(workspace.name)
                setNameError(undefined)
                rename.reset()
              }}
            >
              Cancel
            </Button>
          )}
        </div>
      )}
    </form>
  )
}

function DeleteWorkspace({ workspace }: { workspace: WorkspaceDetail }) {
  const [confirming, setConfirming] = useState(false)
  const members = workspace.membersCount

  return (
    <div className="flex flex-col items-start gap-4">
      <p className="text-body text-ink-muted">
        Deletes every document, folder, comment, version and chat message in{' '}
        <span className="font-medium text-ink-strong">{workspace.name}</span>
        {members > 1 ? `, and removes all ${members} members` : ''}. Pending invitations stop
        working.
      </p>
      <Button variant="danger" onClick={() => setConfirming(true)}>
        Delete workspace
      </Button>
      <DeleteWorkspaceDialog
        workspace={workspace}
        open={confirming}
        onClose={() => setConfirming(false)}
      />
    </div>
  )
}

interface DeleteWorkspaceDialogProps {
  workspace: WorkspaceDetail
  open: boolean
  onClose: () => void
}

/** Asks for the workspace name before deleting, so a slip of the mouse can't destroy it. */
function DeleteWorkspaceDialog({ workspace, open, onClose }: DeleteWorkspaceDialogProps) {
  const formId = useId()
  const navigate = useNavigate()
  const remove = useDeleteWorkspace(workspace.id)
  const [typed, setTyped] = useState('')
  const confirmed = typed.trim() === workspace.name

  function close() {
    // Closing while the delete is running doesn't cancel it; it still finishes and leaves.
    setTyped('')
    if (!remove.isPending) remove.reset()
    onClose()
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!confirmed || remove.isPending) return
    remove.mutate(undefined, {
      // Leave the workspace's pages before anything reads the deleted workspace again.
      onSuccess: () => navigate('/', { replace: true }),
    })
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Delete this workspace?"
      description="This can't be undone."
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={remove.isPending}>
            Cancel
          </Button>
          <Button
            type="submit"
            form={formId}
            variant="danger"
            loading={remove.isPending}
            disabled={!confirmed}
          >
            Delete permanently
          </Button>
        </>
      }
    >
      <form id={formId} noValidate onSubmit={handleSubmit} className="flex flex-col gap-4">
        {remove.error && <Notice tone="error">{describeError(remove.error)}</Notice>}
        <TextField
          label={`Type “${workspace.name}” to confirm`}
          name="confirm-workspace-name"
          autoComplete="off"
          autoFocus
          spellCheck={false}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
        />
      </form>
    </Dialog>
  )
}

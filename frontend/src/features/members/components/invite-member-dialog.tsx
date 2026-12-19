import { useId, useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { TextField } from '@/components/ui/input'
import { Notice } from '@/components/ui/notice'
import { describeError, serverFieldErrors } from '@/features/auth/form-errors'
import { useCurrentUser } from '@/features/auth/session'
import { checkEmail, normalizeEmail } from '@/features/auth/validation'
import { isApiError } from '@/lib/api/api-error'
import { cn } from '@/lib/cn'
import { useInviteMember } from '../hooks'
import { invitableRoles } from '../permissions'
import type { InvitableRole, WorkspaceMember } from '../types'

interface InviteMemberDialogProps {
  workspaceId: string
  workspaceName: string
  /** Current members, to catch "already a member" before sending. */
  members: WorkspaceMember[]
  open: boolean
  onClose: () => void
}

export function InviteMemberDialog({
  workspaceId,
  workspaceName,
  members,
  open,
  onClose,
}: InviteMemberDialogProps) {
  const formId = useId()
  const invite = useInviteMember(workspaceId)

  function close() {
    if (!invite.isPending) invite.reset()
    onClose()
  }

  return (
    <Dialog
      open={open}
      onClose={close}
      title={`Invite people to ${workspaceName}`}
      description="We'll email them a link. It works for 7 days, even if they don't have an account yet."
      footer={
        <>
          <Button variant="secondary" onClick={close} disabled={invite.isPending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} loading={invite.isPending}>
            Send invitation
          </Button>
        </>
      }
    >
      {/* Mounted only while open: each opening starts empty. */}
      <InviteForm
        id={formId}
        members={members}
        pending={invite.isPending}
        onSubmit={(input, setFieldError, setFormError) =>
          invite.mutate(input, {
            onSuccess: onClose,
            onError: (error) => {
              const fieldError = serverFieldErrors(error, { email: 'email' }).email
              // "Already a member", "already invited", "can't invite yourself" concern the email.
              const aboutEmail =
                isApiError(error) &&
                (error.status === 409 || (error.status === 400 && error.details.length === 0))
              if (fieldError) setFieldError(fieldError)
              else if (aboutEmail) setFieldError(error.message)
              else setFormError(describeError(error))
            },
          })
        }
      />
    </Dialog>
  )
}

interface InviteFormProps {
  id: string
  members: WorkspaceMember[]
  pending: boolean
  onSubmit: (
    input: { email: string; role: InvitableRole },
    setFieldError: (message: string) => void,
    setFormError: (message: string) => void,
  ) => void
}

function InviteForm({ id, members, pending, onSubmit }: InviteFormProps) {
  const user = useCurrentUser()
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<InvitableRole>('EDITOR')
  const [emailError, setEmailError] = useState<string>()
  const [formError, setFormError] = useState<string | null>(null)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    setFormError(null)

    const address = normalizeEmail(email)
    let problem = checkEmail(email)
    if (!problem && address === user.email.toLowerCase()) {
      problem = "That's you. You're already in this workspace."
    }
    if (!problem && members.some((member) => member.email.toLowerCase() === address)) {
      problem = 'This person is already a member.'
    }
    setEmailError(problem)
    if (!problem) onSubmit({ email: address, role }, setEmailError, setFormError)
  }

  return (
    <form id={id} noValidate onSubmit={handleSubmit} className="flex flex-col gap-5">
      {formError && <Notice tone="error">{formError}</Notice>}

      <TextField
        label="Email address"
        type="email"
        name="invite-email"
        autoComplete="off"
        inputMode="email"
        autoFocus
        placeholder="name@example.com"
        value={email}
        error={emailError}
        onChange={(event) => {
          setEmail(event.target.value)
          setEmailError(undefined)
        }}
      />

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-ui font-medium text-ink-strong">Role</legend>
        {invitableRoles.map((option) => (
          <label
            key={option.role}
            className={cn(
              'flex cursor-pointer items-start gap-3 rounded-field px-3.5 py-3 ring-1 ring-inset transition-colors',
              role === option.role
                ? 'bg-sky-wash/60 ring-sky'
                : 'ring-line-strong hover:bg-surface-soft',
            )}
          >
            <input
              type="radio"
              name="invite-role"
              value={option.role}
              checked={role === option.role}
              onChange={() => setRole(option.role)}
              className="mt-0.5 size-4 accent-primary"
            />
            <span className="flex flex-col gap-0.5">
              <span className="text-ui font-medium text-ink-strong">{option.label}</span>
              <span className="text-small text-ink-muted">{option.description}</span>
            </span>
          </label>
        ))}
        <p className="text-caption text-ink-faint">
          Need an admin? Once they've joined, the owner can promote them from the members list.
        </p>
      </fieldset>
    </form>
  )
}

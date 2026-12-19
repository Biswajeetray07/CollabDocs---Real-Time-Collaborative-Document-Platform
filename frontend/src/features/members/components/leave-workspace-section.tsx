import { useState } from 'react'
import { useNavigate } from 'react-router'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { SettingsSection } from '@/components/ui/settings-section'
import { TextLink } from '@/components/ui/text-link'
import { describeError } from '@/features/auth/form-errors'
import type { WorkspaceDetail } from '@/features/workspaces/types'
import { useLeaveWorkspace } from '../hooks'
import { canLeave } from '../permissions'

/** Workspace settings block: leave (any member but the owner, who is told what to do instead). */
export function LeaveWorkspaceSection({ workspace }: { workspace: WorkspaceDetail }) {
  const navigate = useNavigate()
  const leave = useLeaveWorkspace(workspace.id)
  const [confirming, setConfirming] = useState(false)

  if (!canLeave(workspace.role)) {
    return (
      <SettingsSection
        title="Leave workspace"
        description="The owner can't leave their own workspace."
      >
        <p className="text-body text-ink-muted">
          To leave, first{' '}
          <TextLink to="../members" relative="path">
            make another member the owner
          </TextLink>
          , or delete the workspace below.
        </p>
      </SettingsSection>
    )
  }

  function close() {
    if (!leave.isPending) leave.reset()
    setConfirming(false)
  }

  return (
    <SettingsSection
      tone="danger"
      title="Leave workspace"
      description="You lose access to its documents. Someone has to invite you again to come back."
    >
      <div className="flex flex-col items-start gap-4">
        <Button variant="danger" onClick={() => setConfirming(true)}>
          Leave workspace
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        onClose={close}
        onConfirm={() =>
          leave.mutate(undefined, {
            // Leave its pages before anything reads the workspace again.
            onSuccess: () => navigate('/', { replace: true }),
          })
        }
        tone="danger"
        title={`Leave ${workspace.name}?`}
        description="You'll need a new invitation to get back in."
        confirmLabel="Leave"
        pending={leave.isPending}
        error={leave.error ? describeError(leave.error) : null}
      />
    </SettingsSection>
  )
}

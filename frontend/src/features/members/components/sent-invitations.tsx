import { Button } from '@/components/ui/button'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import { RoleTag } from '@/features/workspaces/components/role-tag'
import { formatDate } from '@/lib/format'
import { useCancelInvitation } from '../hooks'
import { isOpenInvitation } from '../permissions'
import { useSentInvitations } from '../queries'

/** Pending invitations of a workspace, for owners and admins, with Cancel. */
export function SentInvitations({ workspaceId }: { workspaceId: string }) {
  const invitations = useSentInvitations(workspaceId, true)
  const cancel = useCancelInvitation(workspaceId)
  const cancellingId = cancel.isPending ? cancel.variables?.id : undefined

  if (invitations.isPending) {
    return (
      <div className="flex justify-center py-6 text-ink-faint">
        <Spinner className="size-5" label="Loading invitations" />
      </div>
    )
  }

  if (invitations.isError) {
    return (
      <QueryError
        what="pending invitations"
        error={invitations.error}
        onRetry={() => void invitations.refetch()}
        retrying={invitations.isFetching}
      />
    )
  }

  const open = invitations.data.filter(isOpenInvitation)

  if (open.length === 0) {
    return (
      <p className="rounded-card bg-surface-soft px-5 py-4 text-small text-ink-muted">
        No pending invitations.
      </p>
    )
  }

  return (
    <ul className="divide-y divide-line-soft rounded-card bg-canvas ring-1 ring-line-soft ring-inset">
      {open.map((invitation) => (
        <li key={invitation.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-ui font-medium text-ink-strong">
              {invitation.invitee.email}
            </span>
            <span className="truncate text-caption text-ink-muted">
              Invited by {invitation.inviter.name ?? invitation.inviter.email} · expires{' '}
              {formatDate(invitation.expiresAt)}
            </span>
          </div>
          <RoleTag role={invitation.role} />
          <Button
            variant="ghost"
            size="sm"
            loading={cancellingId === invitation.id}
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(invitation)}
          >
            Cancel
          </Button>
        </li>
      ))}
    </ul>
  )
}

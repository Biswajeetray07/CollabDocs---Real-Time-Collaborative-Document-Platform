import { MailIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Eyebrow } from '@/components/ui/eyebrow'
import { Notice } from '@/components/ui/notice'
import { describeError } from '@/features/auth/form-errors'
import { RoleTag } from '@/features/workspaces/components/role-tag'
import { formatDate } from '@/lib/format'
import { useRespondToInvitation } from '../hooks'
import { isOpenInvitation } from '../permissions'
import { useReceivedInvitations } from '../queries'

/**
 * Home page block: invitations waiting for your answer. Shows nothing when there are none (or
 * while loading), so it never pushes the workspace list down for no reason.
 */
export function ReceivedInvitations() {
  const received = useReceivedInvitations()
  const respond = useRespondToInvitation()
  const open = received.data?.filter(isOpenInvitation) ?? []

  if (open.length === 0) return null

  const busyId = respond.isPending ? respond.variables?.invitation.id : undefined

  return (
    <section aria-labelledby="received-invitations" className="flex flex-col gap-3">
      <Eyebrow tone="amber">
        <span id="received-invitations">Invitations for you</span>
      </Eyebrow>

      {respond.error && <Notice tone="error">{describeError(respond.error)}</Notice>}

      <ul className="divide-y divide-line-soft rounded-card bg-canvas ring-1 ring-amber-line ring-inset">
        {open.map((invitation) => {
          const busy = busyId === invitation.id
          return (
            <li key={invitation.id} className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-field bg-amber-wash text-amber-deep">
                <MailIcon className="size-4" />
              </span>
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-2 text-ui font-medium text-ink-strong">
                  <span className="truncate">{invitation.workspaceName}</span>
                  <RoleTag role={invitation.role} />
                </span>
                <span className="truncate text-caption text-ink-muted">
                  From {invitation.inviter.name ?? invitation.inviter.email} · expires{' '}
                  {formatDate(invitation.expiresAt)}
                </span>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={respond.isPending}
                  loading={busy && respond.variables?.accept === false}
                  onClick={() => respond.mutate({ invitation, accept: false })}
                >
                  Decline
                </Button>
                <Button
                  size="sm"
                  disabled={respond.isPending}
                  loading={busy && respond.variables?.accept === true}
                  onClick={() => respond.mutate({ invitation, accept: true })}
                >
                  Accept
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

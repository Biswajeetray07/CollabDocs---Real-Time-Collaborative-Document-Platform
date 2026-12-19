import type { ReactNode } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { MailIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { buttonStyles } from '@/components/ui/button-styles'
import { Eyebrow } from '@/components/ui/eyebrow'
import { Notice } from '@/components/ui/notice'
import { QueryError } from '@/components/ui/query-error'
import { Spinner } from '@/components/ui/spinner'
import type { ReturnToState } from '@/app/redirect'
import { describeError } from '@/features/auth/form-errors'
import { useLogout } from '@/features/auth/hooks'
import { useSession } from '@/features/auth/session'
import type { CurrentUser } from '@/features/auth/types'
import { RoleTag } from '@/features/workspaces/components/role-tag'
import { useDocumentTitle } from '@/lib/document-title'
import { formatDate } from '@/lib/format'
import { useRespondToInvitation } from '../hooks'
import { isOpenInvitation } from '../permissions'
import { useReceivedInvitations } from '../queries'
import type { WorkspaceInvitation } from '../types'

/**
 * /invitations/:invitationId, the link in invitation emails. Works signed in or out: a visitor
 * logs in (or signs up and verifies) and comes straight back here.
 *
 * The backend has no "get one invitation" endpoint, so the invitation is looked up among those
 * addressed to the signed-in account. Not finding it can mean a wrong link or a different
 * account; the backend deliberately makes those look the same.
 */
export default function InvitationPage() {
  useDocumentTitle('Invitation')
  const { invitationId = '' } = useParams()
  const session = useSession()

  if (session.isPending) return <CardSpinner label="Loading" />
  if (session.isError) {
    return (
      <QueryError
        what="your session"
        error={session.error}
        onRetry={() => void session.refetch()}
        retrying={session.isFetching}
      />
    )
  }

  if (session.data.status === 'anonymous') return <SignInFirst invitationId={invitationId} />
  return <InvitationForUser invitationId={invitationId} user={session.data.user} />
}

/** Sized for the auth card (the page spinner would stretch it). */
function CardSpinner({ label }: { label: string }) {
  return (
    <div className="flex justify-center py-12 text-ink-faint">
      <Spinner className="size-6" label={label} />
    </div>
  )
}

function Header({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <header className="flex flex-col gap-3">
      <span className="flex size-10 items-center justify-center rounded-card bg-sky-wash text-sky-deep">
        <MailIcon className="size-5" />
      </span>
      <Eyebrow tone="sky">Workspace invitation</Eyebrow>
      <h1 className="text-title">{title}</h1>
      {children && <div className="text-body text-ink-muted">{children}</div>}
    </header>
  )
}

function SignInFirst({ invitationId }: { invitationId: string }) {
  const returnHere: ReturnToState = { from: `/invitations/${invitationId}` }

  return (
    <div className="flex flex-col gap-8">
      <Header title="You've been invited">
        Log in with the email address the invitation was sent to. New to CollabDocs? Create an
        account with that address first.
      </Header>
      <div className="flex flex-col gap-3">
        <Link to="/login" state={returnHere} className={buttonStyles({ size: 'lg' })}>
          Log in
        </Link>
        <Link
          to="/register"
          state={returnHere}
          className={buttonStyles({ variant: 'secondary', size: 'lg' })}
        >
          Create an account
        </Link>
      </div>
    </div>
  )
}

function InvitationForUser({ invitationId, user }: { invitationId: string; user: CurrentUser }) {
  const received = useReceivedInvitations()

  if (received.isPending) return <CardSpinner label="Looking up the invitation" />
  if (received.isError) {
    return (
      <QueryError
        what="your invitations"
        error={received.error}
        onRetry={() => void received.refetch()}
        retrying={received.isFetching}
      />
    )
  }

  const invitation = received.data.find((item) => item.id === invitationId)
  if (!invitation) return <NotForThisAccount email={user.email} />
  if (isOpenInvitation(invitation)) return <OpenInvitation invitation={invitation} />
  return <ClosedInvitation invitation={invitation} />
}

function OpenInvitation({ invitation }: { invitation: WorkspaceInvitation }) {
  const navigate = useNavigate()
  const respond = useRespondToInvitation()
  const accepting = respond.isPending && respond.variables?.accept === true
  const declining = respond.isPending && respond.variables?.accept === false
  const inviter = invitation.inviter.name ?? invitation.inviter.email

  return (
    <div className="flex flex-col gap-8">
      <Header title={`Join ${invitation.workspaceName}`}>
        <span className="font-medium text-ink-strong">{inviter}</span> invited you to join as{' '}
        <RoleTag role={invitation.role} className="align-middle" />.
      </Header>

      {respond.error && <Notice tone="error">{describeError(respond.error)}</Notice>}

      <div className="flex flex-col gap-3">
        <Button
          size="lg"
          loading={accepting}
          disabled={respond.isPending}
          onClick={() =>
            respond.mutate(
              { invitation, accept: true },
              { onSuccess: (updated) => navigate(`/w/${updated.workspaceId}`, { replace: true }) },
            )
          }
        >
          Accept and open workspace
        </Button>
        <Button
          variant="secondary"
          size="lg"
          loading={declining}
          disabled={respond.isPending}
          onClick={() => respond.mutate({ invitation, accept: false })}
        >
          Decline
        </Button>
      </div>

      <p className="text-center font-mono text-caption text-ink-faint">
        Expires {formatDate(invitation.expiresAt)}
      </p>
    </div>
  )
}

const closedMessages: Record<string, { title: string; body: string }> = {
  ACCEPTED: { title: 'Already accepted', body: 'You accepted this invitation.' },
  DECLINED: {
    title: 'Invitation declined',
    body: 'You declined this invitation. Ask for a new one if you change your mind.',
  },
  CANCELLED: {
    title: 'Invitation cancelled',
    body: 'Whoever sent it has withdrawn it. Ask them for a new one if you still need access.',
  },
  EXPIRED: {
    title: 'Invitation expired',
    body: 'Invitations work for 7 days. Ask for a new one to join.',
  },
}

function ClosedInvitation({ invitation }: { invitation: WorkspaceInvitation }) {
  // A PENDING invitation past its date is expired, whatever the server stored.
  const status = invitation.status === 'PENDING' ? 'EXPIRED' : invitation.status
  const message = closedMessages[status]

  return (
    <div className="flex flex-col gap-8">
      <Header title={message.title}>
        {invitation.workspaceName}: {message.body}
      </Header>
      {status === 'ACCEPTED' ? (
        <Link
          to={`/w/${invitation.workspaceId}`}
          className={buttonStyles({ size: 'lg', className: 'w-full' })}
        >
          Open {invitation.workspaceName}
        </Link>
      ) : (
        <Link to="/" className={buttonStyles({ variant: 'secondary', size: 'lg' })}>
          Go to your workspaces
        </Link>
      )}
    </div>
  )
}

function NotForThisAccount({ email }: { email: string }) {
  const logout = useLogout()

  return (
    <div className="flex flex-col gap-8">
      <Header title="This invitation isn't for this account">
        You're logged in as <span className="font-medium text-ink-strong">{email}</span>. The
        invitation may have been sent to another address, or the link is no longer valid.
      </Header>
      <div className="flex flex-col gap-3">
        <Button size="lg" loading={logout.isPending} onClick={() => logout.mutate()}>
          Log in with another account
        </Button>
        <Link to="/" className={buttonStyles({ variant: 'secondary', size: 'lg' })}>
          Go to your workspaces
        </Link>
      </div>
    </div>
  )
}

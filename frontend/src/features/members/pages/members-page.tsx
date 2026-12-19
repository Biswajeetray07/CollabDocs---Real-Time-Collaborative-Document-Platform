import { useState } from 'react'
import { PlusIcon } from '@/components/icons'
import { Button } from '@/components/ui/button'
import { Eyebrow } from '@/components/ui/eyebrow'
import { QueryError } from '@/components/ui/query-error'
import { PageSpinner } from '@/components/ui/spinner'
import { useCurrentWorkspace } from '@/features/workspaces/queries'
import { useDocumentTitle } from '@/lib/document-title'
import { InviteMemberDialog } from '../components/invite-member-dialog'
import { MemberList } from '../components/member-list'
import { SentInvitations } from '../components/sent-invitations'
import { canInvite } from '../permissions'
import { useMembers } from '../queries'

/** /w/:workspaceId/members */
export default function MembersPage() {
  const workspace = useCurrentWorkspace()
  useDocumentTitle('Members', workspace.name)
  const members = useMembers(workspace.id)
  const [inviting, setInviting] = useState(false)
  const mayInvite = canInvite(workspace.role)
  const count = members.data?.length ?? workspace.membersCount

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-8">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-2">
          <Eyebrow tone="sky">{workspace.name}</Eyebrow>
          <h1 className="text-title">Members</h1>
          <p className="font-mono text-caption text-ink-muted">
            {count} member{count === 1 ? '' : 's'}
          </p>
        </div>
        {mayInvite && (
          <Button icon={<PlusIcon className="size-4" />} onClick={() => setInviting(true)}>
            Invite people
          </Button>
        )}
      </div>

      {members.isPending ? (
        <PageSpinner label="Loading members" />
      ) : members.isError ? (
        <QueryError
          what="the members"
          error={members.error}
          onRetry={() => void members.refetch()}
          retrying={members.isFetching}
        />
      ) : (
        <MemberList workspace={workspace} members={members.data} />
      )}

      {mayInvite && (
        <section aria-labelledby="pending-invitations" className="flex flex-col gap-3">
          <h2 id="pending-invitations" className="text-subheading">
            Pending invitations
          </h2>
          <SentInvitations workspaceId={workspace.id} />
        </section>
      )}

      {mayInvite && (
        <InviteMemberDialog
          workspaceId={workspace.id}
          workspaceName={workspace.name}
          members={members.data ?? []}
          open={inviting}
          onClose={() => setInviting(false)}
        />
      )}
    </div>
  )
}
